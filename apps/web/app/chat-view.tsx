"use client";

import { parseJson } from "./json-viewer";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MAX_ATTACHMENT_BYTES, MAX_TEXT_LENGTH, isAvailable, previewKind, type Message, type PairEvent } from "@landrop/protocol";
import { Bubble, LONG_PRESS_MS, TIME_GAP_MS } from "./bubble";
import type { AlbumTileData } from "./album";
import { groupAlbums, tileKind } from "./albums";
import { ChatAvatar, type ChatKind } from "./chat-list";
import { canOpenFile } from "./file-viewer";
import { PickedTray } from "./picked-tray";
import { MentionSuggestions, Mentions, composerMentions, mentionMatches, type MentionsHere } from "./mentions";
import { mentionTyped, type Mentionable } from "@landrop/protocol/mentions";
import type { Receipt } from "./receipts";
import { SelectionBar, type SelectionActions } from "./selection";
import type { Progress, ReadingFolder } from "./landrop";
import {
  Avatar,
  BackIcon,
  CameraIcon,
  ChevronIcon,
  CloseIcon,
  DropdownMenu,
  FILLED_BUTTON,
  FileIcon,
  FolderIcon,
  ICON_BUTTON,
  ImageIcon,
  LockIcon,
  PinIcon,
  PlusIcon,
  SHEET_ITEM,
  SearchIcon,
  TEXT_BUTTON,
  SendIcon,
  Sheet,
  Spinner,
  PickMark,
  colourFor,
  formatBytes,
  formatDay,
  formatTime,
  textAsFile,
  EditIcon,
  WifiIcon,
} from "./ui";
import { useSeenEdits } from "./seen-edits";
import { HistoryBanner } from "./pair-card";

/**
 * Browsers name every pasted screenshot or copied image "image.png"; give each a distinct,
 * recognisable name so several pasted images can be told apart in the chat.
 */
function namePasted(file: File): File {
  if (!/^image\.\w+$/.test(file.name)) return file;
  const stamp = new Date().toLocaleString([], { dateStyle: "short", timeStyle: "medium" }).replace(/[/:]/g, ".");
  return new File([file], `Pasted image ${stamp}${file.name.slice(file.name.lastIndexOf("."))}`, { type: file.type });
}

/**
 * Someone's live draft, growing a letter at a time even when several arrive at once (fast typing); a paste shows
 * at once, and so does anything deleted or changed.
 */
function LetterByLetter({ text }: { text: string }) {
  // Starts empty, so a draft that appears in one go still types itself out.
  const [shown, setShown] = useState("");
  useEffect(() => {
    const behind = text.length - shown.length;
    if (shown === text) return;
    const typed = text.startsWith(shown) && behind <= 40;
    const timer = setTimeout(() => setShown(typed ? text.slice(0, shown.length + 1) : text), typed ? 35 : 0);
    return () => clearTimeout(timer);
  }, [text, shown]);
  // The newest letter eases in; the rest is plain text, so long drafts stay cheap.
  return (
    <>
      {shown.slice(0, -1)}
      {shown && (
        <span key={shown.length} className="letter-in">
          {shown.slice(-1)}
        </span>
      )}
      <span aria-hidden className="caret" />
    </>
  );
}

/** Three dots rising in turn, as in "typing…". */
function TypingDots() {
  return (
    <span aria-hidden className="inline-flex items-center gap-[3px] align-middle">
      <span className="typing-dot size-1.5 rounded-full bg-current" />
      <span className="typing-dot size-1.5 rounded-full bg-current" />
      <span className="typing-dot size-1.5 rounded-full bg-current" />
    </span>
  );
}

export interface OpenChat {
  id: string;
  title: string;
  kind: ChatKind;
  /** A group's drawn icon, by id. */
  icon?: string;
  online: boolean;
  /** A paired device that's offline: a grey dot where the green one goes; orange while it's being connected to. */
  offline?: boolean;
  connecting?: boolean;
  /** Who is in it or online, or "online" / "last seen …" for a private chat. */
  subtitle: string;
  /** "typing…" or "Sam is typing…", shown above the message box, for those whose drafts don't show there. */
  typing?: string;
  /** A chat with a paired laptop: what only those chats can do. */
  paired?: PairedChat;
  /** A phone with the LANDrop app, which this computer (named here) passes the chat on to and can read. */
  relayedBy?: string;
}

export interface PairedChat {
  /** Either side unpaired: the history stays readable, nothing can be sent. */
  unpaired: boolean;
  /** A history coming back from the other laptop: how much has come. */
  restoring?: { got: number; total: number };
  /**
   * The last way left, offered only when every other has failed: a paired phone never reached on this Wi-Fi scans
   * this computer's code, and both find each other from there.
   */
  onShowCode?: () => void;
  /** When the two laptops paired and unpaired, oldest first: shown among the messages, like the day chips. */
  events: readonly PairEvent[];
  /** The other laptop is on this Wi-Fi now, so it can be paired with again. */
  here: boolean;
  onUnpair: () => void;
  /** Shows the security code, to compare with the one on the other laptop. */
  onSecurityCode: () => void;
  onAskHistory: () => void;
  onPairAgain: () => void;
  /** The other device asks for this laptop's copy of the chat, waiting for Allow or Decline. */
  historyAsk?: { total: number; bytes: number; onAnswer: (allowed: boolean) => void };
}

export function ChatView({
  chat,
  liveDrafts = [],
  messages,
  selfId,
  nameOf,
  progress,
  urls,
  composer,
  onBack,
  onGroupInfo,
  onShowFiles,
  onLeaveGroup,
  onClearChat,
  onOpenMedia,
  onOpenFolder,
  onOpenFile,
  onShareAgain,
  onWant,
  onCopied,
  onCopyChoice,
  localPreviews,
  focusId,
  onFocused,
  onOpenSender,
  receiptOf,
  onReply,
  onLongPress,
  onOpenAlbum,
  onLongPressAlbum,
  selection,
  pinned,
  chatPinned,
  onTogglePinChat,
  onRename,
  mentions,
  wifi,
}: {
  chat: OpenChat;
  /** Others' live drafts (with Live typing on) and what they've picked to send, as they change. */
  liveDrafts?: { id: string; name: string; draft?: string; attachments?: string }[];
  messages: Message[];
  selfId?: string;
  nameOf: (id: string | undefined, fallback: string) => string;
  progress: Record<string, Progress>;
  urls: (messageId: string) => { download: string; preview: string };
  composer: {
    text: string;
    files: File[];
    replyTo?: Message;
    /** One of your own messages whose words are in the box, to be changed rather than sent anew. */
    editing?: Message;
    cancelEdit: () => void;
    setText: (text: string) => void;
    removeFile: (index: number) => void;
    /** Whether a picked file will stream from this device instead of uploading. */
    streams: (file: File) => boolean;
    /** Too big to upload: it can only stream. */
    mustStream: (file: File) => boolean;
    /** Off in the Wi-Fi Lounge, where every file stays on this LANDrop for the others to pull: no switch to show. */
    canStream: boolean;
    /** Stream this one file, or upload it, whatever Settings says. */
    setStreams: (file: File, on: boolean) => void;
    /** In the Wi-Fi Lounge: how long picked files stay offered to the other LANDrops. */
    expiry?: { at: number; set: (at: number) => void };
    chooseFiles: (files: File[]) => void;
    /** What a folder picker returned: the folder's files with their paths. */
    pickFolder: (list: FileList) => void;
    /** A folder dropped in; it's listed file by file, shown in `readingFolders` until it's ready. */
    dropFolder: (entry: FileSystemDirectoryEntry) => void;
    readingFolders: ReadingFolder[];
    cancelReply: () => void;
    /** Sends what's typed and picked, plus `extra` files (a voice message). */
    send: (extra?: File[]) => void;
    notice: (text: string) => void;
  };
  /** Leaves the chat: back to the list on phones, the welcome screen on computers. */
  onBack: () => void;
  /** A group's members, name and settings. */
  onGroupInfo: () => void;
  /** Everything shared in the chat: photos, videos and files. */
  onShowFiles: () => void;
  /** Asks first. */
  onLeaveGroup: () => void;
  /** Clear the group or delete a private chat (asks first). */
  onClearChat: () => void;
  onOpenMedia: (message: Message) => void;
  onOpenFolder: (message: Message) => void;
  /** Opens a PDF, text or code file in LANDrop's viewer. */
  onOpenFile: (message: Message) => void;
  /** Streams one of your files that went offline again. */
  onShareAgain: (message: Message) => void;
  /** Fetches a Wi-Fi Lounge file from its sender's LANDrop: now, or the moment they're back. */
  onWant: (message: Message) => void;
  onCopied: (message: Message) => void;
  /** The copy beside a message's words: the same Copy text or Save as .txt choice the selection bar's Copy gives. */
  onCopyChoice: (message: Message) => void;
  /** Your own photos and videos, from this device, by message: shown while they upload. */
  localPreviews: Record<string, string>;
  /** A message to bring into view and flash, once it's here: one a notification or link points at. */
  focusId?: string;
  /** The focused message is in view. */
  onFocused: () => void;
  /** Opens the private chat with whoever sent a message. */
  onOpenSender: (deviceId: string) => void;
  /** The ticks on one of your messages; none in the chat with yourself. */
  receiptOf: (message: Message) => Receipt | undefined;
  onReply: (message: Message) => void;
  onLongPress: (message: Message) => void;
  /** Opens an album's view at one of its items. */
  onOpenAlbum: (messages: Message[], startId: string) => void;
  /** Press and hold on an album: the album's actions. */
  onLongPressAlbum: (messages: Message[]) => void;
  /** The chat's pinned message, shown as a banner under the header. */
  pinned?: { id: string; sender: string; preview: string; onUnpin: () => void };
  /** This chat is pinned to the top of the list. */
  chatPinned: boolean;
  onTogglePinChat: () => void;
  /** Names the shared chat; only that chat has it. */
  onRename: () => void;
  /** A group's or the Lounge's @mentions; absent in other chats. Kept the same object while nothing in it changes. */
  mentions?: MentionsHere;
  /**
   * The Wi-Fi Lounge on this computer's own window: whose Wi-Fi's messages show, and the pick of another. Another
   * Wi-Fi's (`current` false) is read only: no box to write in.
   */
  wifi?: { name: string; current: boolean; loading?: boolean; onOpen: () => void };
  /** Set while messages are picked: which are, and what can be done with them. */
  selection?: SelectionActions & {
    ids: ReadonlySet<string>;
    onToggle: (message: Message) => void;
    /** An album's one checkbox: picks all of it, or, when all are picked, none. */
    onToggleMany: (messages: Message[]) => void;
    onCancel: () => void;
  };
}) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** Whether the view stays at the newest message as the chat grows: until the user scrolls up. */
  const atBottomRef = useRef(true);
  const { text, files, replyTo, editing } = composer;
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const touch = () => matchMedia("(pointer: coarse)").matches;
  /** Where the cursor is in the message box, for the "@" being typed before it. */
  const [cursor, setCursor] = useState(0);
  const mentionChoices = mentions ? mentionMatches(mentions.people, mentionTyped(text, cursor)) : [];
  /** The message box's words with each whole "@Name" coloured, drawn behind its clear text; undefined with none. */
  const tinted = composerMentions(text, mentions);
  const tintRef = useRef<HTMLDivElement>(null);
  // Scrolled with the box, also when the colour first shows on a box already scrolled down.
  useLayoutEffect(() => {
    if (tintRef.current && fieldRef.current) tintRef.current.scrollTop = fieldRef.current.scrollTop;
  });
  /** Puts the picked person's name in place of the "@" being typed, and the cursor after it. */
  function pickMention(who: Mentionable) {
    const at = text.lastIndexOf("@", cursor - 1);
    if (at < 0) return;
    const name = `@${who.name} `;
    composer.setText(text.slice(0, at) + name + text.slice(cursor));
    setCursor(at + name.length);
    requestAnimationFrame(() => {
      fieldRef.current?.focus();
      fieldRef.current?.setSelectionRange(at + name.length, at + name.length);
    });
  }

  /**
   * Search in this chat: what's typed, what was last searched for (Enter or the search button; typing alone
   * never moves the chat), and which match is shown, counted from the oldest. Undefined when not searching.
   */
  const [searching, setSearch] = useState<{ chatId: string; query: string; searched: string; at: number }>();
  // A search belongs to the chat it was started in; another chat opens without one.
  const search = searching?.chatId === chat.id ? searching : undefined;
  const needle = search?.searched.trim().toLowerCase() ?? "";
  const matches = needle
    ? messages.filter((m) => (m.text ?? "").toLowerCase().includes(needle) || (m.attachment?.name ?? "").toLowerCase().includes(needle)).map((m) => m.id)
    : [];
  const at = search ? Math.min(search.at, matches.length - 1) : -1;
  const currentMatch = at >= 0 ? matches[at] : undefined;

  // Only the newest messages are drawn, and older ones a page at a time as the user scrolls up: a long chat
  // full of photos would otherwise keep every one of them in memory. Until older ones are asked for, the
  // newest page follows new messages, so a chat left open doesn't grow without end.
  const [paging, setPaging] = useState<{ chatId: string; fromId: string }>();
  const anchored = paging?.chatId === chat.id ? messages.findIndex((m) => m.id === paging.fromId) : -1;
  const first = anchored >= 0 ? anchored : Math.max(0, messages.length - PAGE);
  /** Draws messages from `index` on, so older ones can be scrolled to. */
  const showFrom = (index: number) => {
    const from = messages[Math.max(0, index)];
    if (from) setPaging({ chatId: chat.id, fromId: from.id });
  };
  const topRef = useRef<HTMLDivElement>(null);
  /** The message at the top before older ones were added above it, and where it was, to keep it there. */
  const keepPlace = useRef<{ id: string; top: number }>(undefined);
  /** A message asked for before it was drawn: shown once it is. */
  const pendingJump = useRef<{ id: string; smooth: boolean }>(undefined);

  /** Searches for what's typed, starting on the newest match as WhatsApp does; older ones are up. */
  const runSearch = () => {
    if (!search) return;
    const q = search.query.trim().toLowerCase();
    const count = q ? messages.filter((m) => (m.text ?? "").toLowerCase().includes(q) || (m.attachment?.name ?? "").toLowerCase().includes(q)).length : 0;
    setSearch({ ...search, searched: search.query, at: count - 1 });
  };
  const step = (by: number) => setSearch((s) => s && { ...s, at: Math.max(0, Math.min(matches.length - 1, at + by)) });

  // Open at the newest message, and follow new ones as they arrive, like a chat app.
  useLayoutEffect(() => {
    atBottomRef.current = true;
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [chat.id, messages.length]);

  // Photos and videos finish loading after the chat opens and grow, pushing the newest message out
  // of view; so does the phone keyboard opening. Stay at the bottom unless the user scrolled up.
  useEffect(() => {
    const scroller = scrollerRef.current!;
    let height = scroller.clientHeight;
    const onScroll = () => {
      // The keyboard opening shrinks the list and the browser shifts it while it settles: that isn't the user scrolling up.
      if (scroller.clientHeight !== height) return;
      atBottomRef.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
    };
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) scroller.scrollTop = scroller.scrollHeight;
      height = scroller.clientHeight;
    });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(scroller);
    observer.observe(contentRef.current!);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, []);

  // Rows only redraw when their own message changes, so their handlers are read at call time, never stale.
  const handlers = useRef<RowActions>(undefined!);
  const loadOlder = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    handlers.current = { onOpenMedia, onOpenFolder, onOpenFile, onShareAgain, onWant, onCopied, onCopyChoice, onReply, onLongPress, onOpenSender, onToggle: (m) => selection?.onToggle(m), onOpenAlbum, onLongPressAlbum, onToggleMany: (ms) => selection?.onToggleMany(ms), showMessage };
    loadOlder.current = () => {
      const top = messages[first];
      const el = top && document.getElementById(`message-${top.id}`);
      if (el) keepPlace.current = { id: top.id, top: el.getBoundingClientRect().top };
      showFrom(first - PAGE);
    };
  });

  const [rowActions] = useState<RowActions>(() => ({
    onOpenMedia: (m) => handlers.current.onOpenMedia(m),
    onOpenFolder: (m) => handlers.current.onOpenFolder(m),
    onOpenFile: (m) => handlers.current.onOpenFile(m),
    onShareAgain: (m) => handlers.current.onShareAgain(m),
    onWant: (m) => handlers.current.onWant(m),
    onCopied: (m) => handlers.current.onCopied(m),
    onCopyChoice: (m) => handlers.current.onCopyChoice(m),
    onReply: (m) => handlers.current.onReply(m),
    onLongPress: (m) => handlers.current.onLongPress(m),
    onOpenSender: (id) => handlers.current.onOpenSender(id),
    onToggle: (m) => handlers.current.onToggle(m),
    onOpenAlbum: (ms, id) => handlers.current.onOpenAlbum(ms, id),
    onLongPressAlbum: (ms) => handlers.current.onLongPressAlbum(ms),
    onToggleMany: (ms) => handlers.current.onToggleMany(ms),
    showMessage: (id) => handlers.current.showMessage(id),
  }));

  // Photos and videos sent together are drawn as one album; regrouped only when the drawn messages change.
  const items = useMemo(() => groupAlbums(messages.slice(first)), [messages, first]);
  // Each pairing and unpairing sits just before the first message after it; any after the last message come at the end.
  const pairMarks = useMemo(() => {
    const events = chat.paired?.events ?? [];
    const before = new Map<string, PairMark[]>();
    // Kinds this version doesn't know aren't shown or counted.
    const marks = (es: readonly PairEvent[]): PairMark[] =>
      es.flatMap((e) => {
        const text = pairEventText(e, chat.title);
        return text ? [{ key: `${e.kind}-${e.at}`, kind: e.kind, text: `${text} · ${formatDay(e.at)}, ${formatTime(e.at)}` }] : [];
      });
    let next = 0;
    for (const m of messages) {
      const from = next;
      while (next < events.length && events[next]!.at <= m.createdAt) next++;
      const due = marks(events.slice(from, next));
      if (due.length) before.set(m.id, due);
    }
    return { before, after: marks(events.slice(next)) };
  }, [chat.paired?.events, chat.title, messages]);

  // Each match shown is brought to the middle of the chat.
  useEffect(() => {
    if (!currentMatch) return;
    const el = document.getElementById(`message-${currentMatch}`);
    if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
    else rowActions.showMessage(currentMatch);
  }, [currentMatch, rowActions]);

  // Near the top of what's drawn, the next older page is added above.
  useEffect(() => {
    if (first === 0) return;
    const observer = new IntersectionObserver((entries) => entries[0]?.isIntersecting && loadOlder.current?.(), {
      root: scrollerRef.current,
      rootMargin: "800px 0px 0px 0px",
    });
    observer.observe(topRef.current!);
    return () => observer.disconnect();
  }, [first, chat.id]);

  // What was on screen stays put as older messages appear above it (where the browser doesn't already do this).
  useLayoutEffect(() => {
    const kept = keepPlace.current;
    keepPlace.current = undefined;
    const el = kept && document.getElementById(`message-${kept.id}`);
    if (el) scrollerRef.current!.scrollTop += el.getBoundingClientRect().top - kept.top;
  }, [first]);

  // A message asked for before it was drawn is shown once it is.
  useEffect(() => {
    const jump = pendingJump.current;
    if (jump && document.getElementById(`message-${jump.id}`)) {
      pendingJump.current = undefined;
      showMessage(jump.id, jump.smooth);
    }
  });

  /** `smooth: false` jumps straight there: a chat still loading its photos would cut a smooth scroll short. */
  function showMessage(id: string, smooth = true) {
    const el = document.getElementById(`message-${id}`);
    if (!el) {
      // Older than what's drawn: draw from a little before it, then jump straight there (a long smooth
      // scroll is cut short while the newly drawn messages settle).
      const index = messages.findIndex((m) => m.id === id);
      if (index < 0 || index >= first) return false;
      pendingJump.current = { id, smooth: false };
      showFrom(index - 10);
      return true;
    }
    // Stay on it: photos loading below mustn't pull the chat back down to the newest message.
    atBottomRef.current = false;
    el.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "instant" });
    el.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 700, delay: 250 });
    return true;
  }

  // Others' edits not yet looked at, oldest first: the pill takes you to each in turn, and the one it took you to
  // stays highlighted until the next or until you leave the chat.
  const [seenEdits, markEditSeen] = useSeenEdits();
  const unseenEdits = messages.filter((m) => m.editedAt && !m.deleted && m.senderId !== selfId && seenEdits[m.id] !== m.editedAt);
  // Kept with its chat, so opening another chat (or this one again) starts with nothing lit.
  const [editFocusIn, setEditFocus] = useState<{ chatId: string; id: string }>();
  const editFocus = editFocusIn?.chatId === chat.id ? editFocusIn.id : undefined;
  function nextEdit() {
    const m = unseenEdits[0];
    if (!m?.editedAt) return;
    markEditSeen(m.id, m.editedAt);
    setEditFocus({ chatId: chat.id, id: m.id });
    showMessage(m.id);
  }

  // A notification or link pointing at a message: shown once it has arrived (the chat may still be loading).
  useEffect(() => {
    if (focusId && showMessage(focusId, false)) onFocused();
  });

  /** Words pasted that are too long to be a message, waiting on the answer to whether they go as a file. */
  const [longPaste, setLongPaste] = useState<string>();

  /** Pasting an image or file anywhere in the chat attaches it, like dropping it. */
  function attachPasted(e: React.ClipboardEvent) {
    // Too long to be a message: asked here, as it's pasted, so it never lands in the box to fail on send.
    const words = e.clipboardData.getData("text/plain");
    if (words.length > MAX_TEXT_LENGTH) {
      e.preventDefault();
      setLongPaste(words);
      return;
    }
    const pasted = [...e.clipboardData.files];
    if (!pasted.length) return;
    // Copied text (e.g. alongside an image from a web page) still goes into the message as usual.
    if (!e.clipboardData.types.includes("text/plain")) e.preventDefault();
    composer.chooseFiles(pasted.map(namePasted));
  }

  return (
    <Mentions.Provider value={mentions}>
    <div className="flex min-h-0 flex-1 flex-col" onPaste={attachPasted}>
      {longPaste !== undefined && (
        <LongPasteSheet
          text={longPaste}
          onConfirm={() => {
            composer.chooseFiles([textAsFile(longPaste, parseJson(longPaste) !== undefined)]);
            setLongPaste(undefined);
          }}
          onClose={() => setLongPaste(undefined)}
        />
      )}
      {selection ? (
        <SelectionBar
          count={selection.ids.size}
          pin={selection.pin}
          menu={selection.menu}
          filters={selection.filters}
          onCancel={selection.onCancel}
        />
      ) : search ? (
      <header className="z-10 flex h-16 shrink-0 items-center gap-1 bg-bar px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:gap-2 md:px-4 md:pt-0">
        <button onClick={() => setSearch(undefined)} className={`${ICON_BUTTON} text-foreground`} aria-label="Close search" title="Close search">
          <BackIcon />
        </button>
        <input
          autoFocus
          type="search"
          value={search.query}
          onChange={(e) => setSearch({ ...search, query: e.target.value })}
          onKeyDown={(e) => {
            // Enter searches; pressed again for the same words, it goes to the next older match (Shift+Enter: newer).
            // Escape closes the search, not the chat.
            if (e.key === "Enter") {
              e.preventDefault();
              if (search.query !== search.searched) runSearch();
              else step(e.shiftKey ? 1 : -1);
            }
            if (e.key === "Escape") {
              e.stopPropagation();
              setSearch(undefined);
            }
          }}
          placeholder="Search this chat"
          aria-label="Search this chat"
          className="h-10 min-w-0 flex-1 rounded-full bg-field px-4 text-[15px] outline-none placeholder:text-muted"
        />
        <button onClick={runSearch} disabled={!search.query.trim()} className={ICON_BUTTON} aria-label="Search" title="Search">
          <SearchIcon />
        </button>
        <span aria-live="polite" className="shrink-0 px-1 text-[13px] tabular-nums text-muted">
          {needle ? (matches.length ? `${at + 1} of ${matches.length}` : "No results") : ""}
        </span>
        <button onClick={() => step(-1)} disabled={at <= 0} className={ICON_BUTTON} aria-label="Older match" title="Older match">
          <span className="rotate-180">
            <ChevronIcon />
          </span>
        </button>
        <button onClick={() => step(1)} disabled={at < 0 || at >= matches.length - 1} className={ICON_BUTTON} aria-label="Newer match" title="Newer match">
          <ChevronIcon />
        </button>
      </header>
      ) : (
      <header className="z-10 flex h-16 shrink-0 items-center gap-1 bg-bar px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:gap-3 md:px-4 md:pt-0">
        <button onClick={onBack} className={`${ICON_BUTTON} text-foreground md:hidden`} aria-label="Back to chats">
          <BackIcon />
        </button>
        {/* Like WhatsApp, a group's name opens its info; any other chat's, what's been shared in it. */}
        <button
          onClick={chat.kind === "group" ? onGroupInfo : onShowFiles}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          aria-label={chat.kind === "group" ? `${chat.title}: group info` : `${chat.title}: media and files`}
        >
          <ChatAvatar chat={chat} size="header" />
          <span className="min-w-0 flex-1 pl-2 md:pl-0">
            <span className="block truncate text-[16px] font-medium leading-tight">{chat.title}</span>
            <span className="block truncate text-[13px] text-muted">{chat.subtitle}</span>
          </span>
        </button>
        <button onClick={() => setSearch({ chatId: chat.id, query: "", searched: "", at: -1 })} className={ICON_BUTTON} aria-label="Search this chat" title="Search">
          <SearchIcon />
        </button>
        <DropdownMenu
          label="Chat menu"
          items={wifi && !wifi.current ? [
            // A past Wi-Fi's Lounge is only to read: what the menu does would act on this Wi-Fi's.
            { label: "Close chat", onSelect: onBack },
          ] : [
            ...(chat.kind === "group" ? [{ label: "Group info", onSelect: onGroupInfo }] : []),
            { label: "Media and files", onSelect: onShowFiles },
            ...(chat.paired && !chat.paired.unpaired ? [{ label: `Ask ${chat.title} for history`, onSelect: chat.paired.onAskHistory }] : []),
            ...(chat.paired ? [{ label: "Security code", onSelect: chat.paired.onSecurityCode }] : []),
            { label: chatPinned ? "Unpin chat" : "Pin chat to top", onSelect: onTogglePinChat },
            ...(chat.kind === "everyone" ? [{ label: "Rename chat", onSelect: onRename }] : []),
            { label: "Close chat", onSelect: onBack },
            { label: chat.kind === "private" ? "Delete chat" : "Clear chat", onSelect: onClearChat, danger: true },
            ...(chat.kind === "group" ? [{ label: "Leave group", onSelect: onLeaveGroup, danger: true }] : []),
            ...(chat.paired && !chat.paired.unpaired ? [{ label: "Unpair", onSelect: chat.paired.onUnpair, danger: true }] : []),
          ]}
        />
      </header>
      )}

      {wifi && !selection && (
        <div className="z-10 flex shrink-0 justify-center bg-bar px-3 pb-2">
          <button
            onClick={wifi.onOpen}
            aria-label={`Messages from ${wifi.name}${wifi.current ? ", this Wi-Fi" : ""}. Show another Wi-Fi’s`}
            className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-field px-3 py-1 text-[13px] transition-colors hover:bg-hover"
          >
            <span className="shrink-0 text-muted">
              <WifiIcon size={14} />
            </span>
            <span className="truncate">
              {wifi.name}
              {wifi.current && <span className="text-muted"> · this Wi-Fi</span>}
            </span>
            <span className="shrink-0 text-muted">
              <ChevronIcon size={14} />
            </span>
          </button>
        </div>
      )}

      {pinned && !selection && (
        <div className="page-in z-10 flex shrink-0 items-center gap-1 bg-bar px-3 py-1.5">
          <button
            onClick={() => showMessage(pinned.id)}
            aria-label="Go to the pinned message"
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1 text-left transition-colors hover:bg-hover"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
              <PinIcon size={16} />
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] font-medium leading-4 text-accent">Pinned · {pinned.sender}</span>
              <span className="block truncate text-[13px] leading-[18px] text-muted">{pinned.preview}</span>
            </span>
          </button>
          <button onClick={pinned.onUnpin} aria-label="Unpin message" title="Unpin" className={`${ICON_BUTTON} !size-8`}>
            <CloseIcon size={16} />
          </button>
        </div>
      )}

      <div className="wallpaper flex min-h-0 flex-1 flex-col">
        {chat.paired?.historyAsk && !selection && (
          <HistoryBanner name={chat.title} total={chat.paired.historyAsk.total} bytes={chat.paired.historyAsk.bytes} onAnswer={chat.paired.historyAsk.onAnswer} />
        )}
        <main ref={scrollerRef} className="flex-1 overflow-y-auto pb-2 pl-3 pr-8 pt-2 md:pl-[7%] md:pr-[max(7%,2rem)]" aria-live="polite">
          <div ref={contentRef} className="mx-auto flex max-w-4xl flex-col">
            {first > 0 && <div ref={topRef} aria-hidden className="h-px" />}
            {first === 0 && (
            <div className="page-in mx-auto mb-3 mt-2 flex w-full max-w-md items-start gap-3 rounded-xl bg-panel/85 p-3 backdrop-blur">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                <LockIcon />
              </span>
              <div className="min-w-0 text-left">
                <p className="text-[13px] font-medium leading-5">
                  {chat.kind === "everyone"
                    ? "Open to everyone here"
                    : chat.kind === "group"
                      ? "Just this group"
                      : chat.kind === "mine"
                        ? "Just you"
                        : chat.relayedBy
                          ? `Relayed by ${chat.relayedBy}`
                          : "Just the two of you"}
                </p>
                <p className="text-[12.5px] leading-[18px] text-muted">
                  {chat.kind === "everyone"
                    ? "Messages here go to everyone on this Wi-Fi who opens LANDrop. Nothing goes to the internet."
                    : chat.kind === "group"
                      ? "Only the devices in this group see its messages and files. They stay on this Wi-Fi."
                      : chat.kind === "mine"
                        ? "Notes, links and files for yourself. They stay on this computer: nothing here is sent anywhere."
                      : chat.paired
                        ? `Messages and files here are sealed so only your laptop and ${chat.title} can read them. Nothing goes to the internet.`
                      : chat.relayedBy
                        ? `Not end-to-end encrypted: ${chat.title} uses the LANDrop app, and ${chat.relayedBy} passes your messages and files on, so it can read them. Nothing goes to the internet.`
                        : `Messages here are only between you and ${chat.title}, and stay on this Wi-Fi.`}
                </p>
                {chat.paired && !chat.paired.unpaired && !chat.paired.restoring && messages.length === 0 && (
                  <button onClick={chat.paired.onAskHistory} className="mt-1.5 text-[13px] font-medium text-chip-on-ink hover:underline">
                    Ask {chat.title} for your history
                  </button>
                )}
              </div>
            </div>
            )}
            {items.map((item) => {
              const i = first + item.index;
              const prev = messages[i - 1];
              if (item.kind === "album") {
                const m = item.messages[0]!;
                const last = item.messages[item.messages.length - 1]!;
                const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
                const own = m.senderId === selfId;
                const ids = item.messages.map((x) => x.id);
                // The caption is picked, found and pinned with the album it's drawn in.
                const all = item.caption ? [...ids, item.caption.id] : ids;
                return (
                  <AlbumRow
                    key={m.id}
                    messages={item.messages}
                    caption={item.caption}
                    newDay={newDay}
                    marks={marksFor(pairMarks.before, all)}
                    startsRun={newDay || prev.senderId !== m.senderId || m.createdAt - prev.createdAt > TIME_GAP_MS}
                    recent={i + item.messages.length - (item.caption ? 0 : 1) >= messages.length - 6}
                    own={own}
                    groupLike={chat.kind !== "private"}
                    selecting={!!selection}
                    // Ticked when any of it is picked, so picking only its photos still shows.
                    selected={all.some((id) => selection?.ids.has(id))}
                    highlighted={(!!currentMatch && all.includes(currentMatch)) || (!!editFocus && all.includes(editFocus))}
                    nameOf={nameOf}
                    progress={item.messages.map((x) => progress[x.id])}
                    pinned={!!pinned && all.includes(pinned.id)}
                    previewUrls={ids.map((id) => urls(id).preview)}
                    localPreviews={ids.map((id) => localPreviews[id])}
                    receipt={own ? receiptOf(last) : undefined}
                    actions={rowActions}
                  />
                );
              }
              // A run deleted together shows as its last one's deleted line, keyed and placed by its first.
              const m = item.kind === "deleted" ? item.messages[item.messages.length - 1]! : item.message;
              const head = item.kind === "deleted" ? item.messages[0]! : m;
              const ids = item.kind === "deleted" ? item.messages.map((x) => x.id) : [m.id];
              const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(head.createdAt).toDateString();
              const own = m.senderId === selfId;
              const { download, preview } = urls(m.id);
              return (
                <MessageRow
                  key={ids[0]}
                  message={m}
                  deletedCount={ids.length}
                  newDay={newDay}
                  marks={ids.length > 1 ? marksFor(pairMarks.before, ids) : pairMarks.before.get(m.id)}
                  startsRun={newDay || prev.senderId !== m.senderId || head.createdAt - prev.createdAt > TIME_GAP_MS}
                  recent={i + ids.length - 1 >= messages.length - 6}
                  own={own}
                  groupLike={chat.kind !== "private"}
                  selecting={!!selection}
                  selected={!!selection?.ids.has(m.id)}
                  highlighted={currentMatch === m.id || editFocus === m.id}
                  nameOf={nameOf}
                  progress={progress[m.id]}
                  pinned={pinned?.id === m.id}
                  downloadUrl={download}
                  previewUrl={preview}
                  localPreview={localPreviews[m.id]}
                  receipt={own ? receiptOf(m) : undefined}
                  actions={rowActions}
                />
              );
            })}
            {pairMarks.after.length > 0 && (
              <div className="mt-4">
                <PairMarks key={pairMarks.after[pairMarks.after.length - 1]!.key} marks={pairMarks.after} />
              </div>
            )}
            <div ref={bottomRef} />
          </div>
          {/* Floats at the bottom of the chat, over the messages, until every edit in it has been seen. */}
          {unseenEdits.length > 0 && !selection && (
            <div className="pointer-events-none sticky bottom-3 z-20 flex justify-center">
              <button
                onClick={nextEdit}
                className="message-in pointer-events-auto flex items-center gap-1.5 rounded-full bg-accent-fill px-4 py-2 text-[13px] font-semibold text-white transition-transform active:scale-95"
              >
                <EditIcon size={16} />
                {unseenEdits.length === 1 ? "1 message edited" : `${unseenEdits.length} messages edited`}
              </button>
            </div>
          )}
        </main>
        {/* Who's typing, just above the box: what they're writing as it forms (Live typing), or "typing…". It starts where
            their bubbles do, past the avatar column (size-8 and the row's gap-2). */}
        {(liveDrafts.length > 0 || chat.typing) && (
          <div aria-live="polite" aria-label="Typing now" className="mx-auto flex max-h-48 w-full max-w-4xl shrink-0 flex-col items-start gap-1 overflow-y-auto px-3 pb-2 md:px-[7%]">
            {liveDrafts.map((t) => (
              <div key={t.id} className="message-in ml-10 max-w-[80%] rounded-(--bubble-radius) bg-bubble-in px-3 py-1.5 text-(length:--chat-text) leading-(--chat-leading)">
                {chat.kind !== "private" && (
                  <span className="flex items-center gap-2 text-[12.5px] font-medium" style={{ color: colourFor(t.id) }}>
                    {t.name}
                    <TypingDots />
                  </span>
                )}
                <span className="block whitespace-pre-wrap break-words">
                  {t.draft ? <LetterByLetter text={t.draft} /> : <span className="text-muted">Picking {t.attachments}</span>}
                  {t.draft && t.attachments && <span className="text-muted"> · {t.attachments}</span>}
                </span>
              </div>
            ))}
            {chat.typing && (
              <span className="ml-10 flex items-center gap-2 rounded-(--bubble-radius) bg-bubble-in px-3 py-1.5 text-[13px] font-medium text-muted">
                <span className="text-accent">
                  <TypingDots />
                </span>
                {chat.typing}
              </span>
            )}
          </div>
        )}
      </div>

      {chat.paired?.restoring && (
        <p role="status" className="flex items-center justify-center gap-2 bg-bar px-4 pt-2 text-[13px] text-muted">
          <Spinner size={12} /> Getting history… {chat.paired.restoring.got.toLocaleString()} of {chat.paired.restoring.total.toLocaleString()}
        </p>
      )}
      {chat.paired?.onShowCode && !chat.paired.restoring && (
        <p role="status" className="flex flex-wrap items-center justify-center gap-x-2 bg-bar px-4 pt-2 text-[13px] text-muted">
          Is {chat.title} on this Wi-Fi? Scan this computer’s code with it.
          <button onClick={chat.paired.onShowCode} className="font-semibold text-foreground underline underline-offset-2">
            Show code
          </button>
        </p>
      )}
      {wifi && !wifi.current ? (
        <footer role="status" className="z-10 flex items-center justify-center gap-2 bg-bar px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-[14px] text-muted">
          {wifi.loading && <Spinner size={12} />}
          These messages are from {wifi.name}. You’re not on that Wi-Fi, so you can only read them.
        </footer>
      ) : chat.paired?.unpaired ? (
        <footer className="z-10 flex items-center justify-center gap-3 bg-bar px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <p className="text-[14px] text-muted">
            {chat.paired.here ? `You’re no longer paired with ${chat.title}.` : `Unpaired. ${chat.title} is offline now.`}
          </p>
          {/* Pairing needs the other laptop here to answer: on another Wi-Fi, or away, there's no one to ask. */}
          <button onClick={chat.paired.onPairAgain} disabled={!chat.paired.here} className={`${FILLED_BUTTON} shrink-0 whitespace-nowrap`}>
            Pair again
          </button>
        </footer>
      ) : (
      <footer className="relative z-10 bg-bar px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] md:px-4">
        <MentionSuggestions matches={mentionChoices} onPick={pickMention} />
        <div className="flex flex-col gap-1.5">
          {composer.readingFolders.length > 0 && (
            <ul className="flex flex-wrap gap-1.5 md:mx-24">
              {composer.readingFolders.map((r) => (
                <li key={r.id} className="flex min-w-60 flex-col gap-1.5 rounded-lg bg-panel py-2 pl-3 pr-1.5 text-[13px]" aria-live="polite">
                  <div className="flex items-center gap-2">
                    <Spinner size={16} className="text-[#ffbc38]" />
                    <span className="max-w-44 truncate">{r.name}</span>
                    <span className="flex-1 text-muted">
                      {r.read.toLocaleString()} of {r.found.toLocaleString()} files
                      {r.scanning ? ", finding more…" : `, ${(r.found - r.read).toLocaleString()} left`}
                    </span>
                    <button
                      aria-label={`Stop adding ${r.name}`}
                      title="Stop"
                      className="flex size-6 items-center justify-center rounded-full text-muted hover:bg-hover"
                      onClick={r.stop}
                    >
                      <CloseIcon size={16} />
                    </button>
                  </div>
                  <span className="mr-1.5 h-1 overflow-hidden rounded-full bg-field">
                    <span className="block h-full rounded-full bg-[#ffbc38] transition-[width]" style={{ width: `${r.found ? (r.read / r.found) * 100 : 0}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          {files.length > 0 && (
            // In line with the message box: the attach and send buttons' width in from either side.
            <div className="mx-12">
              <PickedTray files={files} streams={composer.streams} mustStream={composer.mustStream} canStream={composer.canStream} setStreams={composer.setStreams} removeFile={composer.removeFile} expiry={composer.expiry} />
            </div>
          )}
          <div className="flex items-end gap-1.5">
                <AttachMenu onFiles={composer.chooseFiles} onFolder={composer.pickFolder} onDropFolder={composer.dropFolder} />
                {/* The reply sits inside the field, on top of what you type, so it lines up with it exactly. */}
                <div className={`flex min-w-0 flex-1 flex-col bg-panel md:bg-field dark:bg-field ${replyTo || editing ? "rounded-2xl" : "rounded-lg"}`}>
                  {editing && <ReplyCard key={editing.id} reply={editing} sender="Edit message" cancelLabel="Cancel edit" onCancel={composer.cancelEdit} />}
                  {replyTo && (
                    <ReplyCard
                      key={replyTo.id}
                      reply={replyTo}
                      sender={replyTo.senderId === selfId ? "You" : nameOf(replyTo.senderId, replyTo.senderName)}
                      thumbnail={replyTo.attachment && isAvailable(replyTo.attachment) && previewKind(replyTo.attachment) === "image" ? urls(replyTo.id).preview : undefined}
                      onCancel={composer.cancelReply}
                    />
                  )}
                <div className="relative flex min-h-[42px] items-end px-3">
                  {tinted && (
                    // Same box as the textarea (padding, font, wrapping, scroll), so each letter sits under its own.
                    <div
                      ref={tintRef}
                      aria-hidden
                      className="pointer-events-none absolute inset-y-0 left-3 right-3 overflow-y-auto whitespace-pre-wrap break-words py-[11px] text-[15px] leading-5 [scrollbar-color:transparent_transparent]"
                    >
                      {tinted}
                    </div>
                  )}
                  <textarea
                    ref={fieldRef}
                    value={text}
                    onChange={(e) => {
                      composer.setText(e.target.value);
                      setCursor(e.target.selectionEnd);
                    }}
                    onSelect={(e) => setCursor(e.currentTarget.selectionEnd)}
                    onScroll={(e) => {
                      if (tintRef.current) tintRef.current.scrollTop = e.currentTarget.scrollTop;
                    }}
                    onKeyDown={(e) => {
                      // Someone to mention is showing: Tab or Enter puts the first one in, rather than sending "@Sa".
                      if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !touch())) && mentionChoices.length) {
                        e.preventDefault();
                        return pickMention(mentionChoices[0]);
                      }
                      // On phones Return adds a line, like WhatsApp; on computers Enter sends.
                      if (e.key === "Enter" && !e.shiftKey && !touch()) {
                        e.preventDefault();
                        composer.send();
                      }
                    }}
                    rows={1}
                    placeholder="Type a message"
                    aria-label="Message"
                    className={`relative max-h-36 min-h-[42px] min-w-0 max-w-full flex-1 resize-none bg-transparent py-[11px] text-[15px] leading-5 outline-none placeholder:text-muted select-text [-webkit-user-select:text] [field-sizing:content] ${tinted ? "text-transparent caret-foreground" : ""}`}
                  />
                </div>
                </div>
                <button
                  onClick={() => composer.send()}
                  disabled={!text.trim() && !files.length}
                  aria-label={editing ? "Save edit" : "Send"}
                  className="flex size-[42px] shrink-0 items-center justify-center rounded-full bg-accent-fill text-white disabled:opacity-40"
                >
                  <SendIcon />
                </button>
          </div>
        </div>
      </footer>
      )}
    </div>
    </Mentions.Provider>
  );
}

/**
 * The message being replied to, on top of the message field: tinted with its sender's colour, a bar down
 * the left, a thumbnail for a photo, and the cancel button inside. Names are mixed toward black (or white
 * in dark mode) so every sender colour stays readable.
 */
function ReplyCard({ reply, sender, thumbnail, onCancel, cancelLabel = "Cancel reply" }: { reply: Message; sender: string; thumbnail?: string; onCancel: () => void; cancelLabel?: string }) {
  const colour = colourFor(reply.senderId ?? reply.senderName);
  const text = reply.text ?? reply.attachment?.name ?? "";
  return (
    <div className="message-in p-1.5 pb-0">
      <div
        className="relative flex min-h-14 items-center gap-3 overflow-hidden rounded-xl py-2 pl-4 pr-1.5 text-[13px] leading-[18px]"
        style={{ background: `color-mix(in srgb, ${colour} 10%, transparent)`, ["--who" as string]: colour }}
      >
        <span aria-hidden className="absolute inset-y-2 left-1.5 w-1 rounded-full" style={{ background: colour }} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-[color-mix(in_srgb,var(--who)_62%,black)] dark:text-[color-mix(in_srgb,var(--who)_55%,white)]">
            {sender}
          </p>
          <p className="line-clamp-2 break-words text-foreground/72">
            {!reply.text && reply.attachment && (thumbnail ? "📷 " : "📄 ")}
            {text}
          </p>
        </div>
        {thumbnail && (
          // eslint-disable-next-line @next/next/no-img-element -- served by the LAN host
          <img src={thumbnail} alt="" className="size-11 shrink-0 rounded-lg object-cover" />
        )}
        <button className="flex size-8 shrink-0 items-center justify-center self-start rounded-full text-muted transition-all hover:bg-black/5 hover:text-foreground active:scale-90 dark:hover:bg-white/10" aria-label={cancelLabel} onClick={onCancel}>
          <CloseIcon size={18} />
        </button>
      </div>
    </div>
  );
}

/** iPhones and iPads can't pick folders in the browser; they can still open folders others share. */
const canPickFolders = () =>
  typeof navigator !== "undefined" && !/iP(hone|ad|od)/.test(navigator.userAgent) && !(/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** The LANDrop Mac app picks folders with the Mac's own picker, which asks nothing more. */
const inMacApp = () => typeof navigator !== "undefined" && /Electron\//.test(navigator.userAgent);

type FolderHandler = (list: FileList) => void;

/** A file input that picks a whole folder, each file with its path inside it. */
function FolderInput({ onFolder, inputRef }: { onFolder: FolderHandler; inputRef?: React.Ref<HTMLInputElement> }) {
  return (
    <input
      ref={inputRef}
      type="file"
      className="hidden"
      // Not in React's types.
      {...{ webkitdirectory: "" }}
      onChange={(e) => {
        if (e.target.files?.length) onFolder(e.target.files);
        e.target.value = "";
      }}
    />
  );
}

/**
 * Sending a folder from a browser. Dropping one in needs no more questions; choosing one makes the
 * browser ask first ("Upload … files to this site?"), a prompt no website can replace, so this says so.
 */
function FolderSheet({
  onFolder,
  onDropFolder,
  onFiles,
  onClose,
}: {
  onFolder: FolderHandler;
  onDropFolder: (entry: FileSystemDirectoryEntry) => void;
  onFiles: (files: File[]) => void;
  onClose: () => void;
}) {
  const [over, setOver] = useState(false);
  // The chat behind has its own drop handling; this sheet keeps its drags to itself.
  const drag = (e: React.DragEvent, entering: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(entering);
  };
  return (
    <Sheet labelledBy="folder-sheet-title" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 id="folder-sheet-title" className="text-[19px] font-medium">
          Send a folder
        </h2>
        <p className="mt-1 text-[14px] text-muted">It’s added straight away, whatever its size, and opens for others the moment you send it.</p>
        <div
          onDragEnter={(e) => drag(e, true)}
          onDragOver={(e) => drag(e, true)}
          onDragLeave={(e) => drag(e, false)}
          onDrop={(e) => {
            drag(e, false);
            // Folders are added as folders; any plain files dropped with them go in as files.
            const items = [...e.dataTransfer.items].filter((item) => item.kind === "file");
            const entries = items.map((item) => item.webkitGetAsEntry());
            onFiles(items.filter((_, i) => !entries[i]?.isDirectory).map((item) => item.getAsFile()!).filter(Boolean));
            for (const entry of entries) if (entry?.isDirectory) onDropFolder(entry as FileSystemDirectoryEntry);
            onClose();
          }}
          className={`mt-5 flex flex-col items-center gap-2 rounded-2xl px-6 py-8 text-center transition-colors pointer-coarse:hidden ${
            over ? "bg-accent/10" : "bg-field"
          }`}
        >
          <span className="flex size-14 items-center justify-center rounded-2xl bg-[#ffbc38] text-white">
            <FolderIcon size={30} />
          </span>
          <p className="text-[16px] font-medium">Drop a folder here</p>
          <p className="text-[13px] text-muted">From Finder or File Explorer</p>
        </div>
        <label className={`${FILLED_BUTTON} mt-5 flex cursor-pointer justify-center`}>
          Choose folder…
          <FolderInput
            onFolder={(list) => {
              onFolder(list);
              onClose();
            }}
          />
        </label>
        <p className="mt-2 text-center text-[12.5px] text-muted">Your browser asks you to confirm before it shares a folder.</p>
      </div>
    </Sheet>
  );
}

/**
 * WhatsApp's "+" button: a sheet of things to attach. Choosing one closes the sheet at once and opens
 * the file picker for its kind. The pickers stay mounted outside the sheet, so a phone's picker or
 * camera can finish and deliver the files after the sheet is gone.
 */
function AttachMenu({
  onFiles,
  onFolder,
  onDropFolder,
}: {
  onFiles: (files: File[]) => void;
  onFolder: FolderHandler;
  onDropFolder: (entry: FileSystemDirectoryEntry) => void;
}) {
  const [open, setOpen] = useState(false);
  const [folderSheet, setFolderSheet] = useState(false);
  const documentRef = useRef<HTMLInputElement>(null);
  const mediaRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const choose = (input: React.RefObject<HTMLInputElement | null>) => {
    setOpen(false);
    input.current?.click();
  };
  const received = (e: React.ChangeEvent<HTMLInputElement>) => {
    onFiles([...(e.target.files ?? [])]);
    e.target.value = "";
  };
  const item = (label: string, icon: ReactNode, colour: string, input: React.RefObject<HTMLInputElement | null>, extra = "") => (
    <button onClick={() => choose(input)} className={`${SHEET_ITEM} ${extra}`}>
      <span style={{ color: colour }}>{icon}</span>
      {label}
    </button>
  );
  const folderIcon = (
    <span className="text-[#ffbc38]">
      <FolderIcon />
    </span>
  );
  return (
    <>
      <input ref={documentRef} type="file" multiple className="hidden" onChange={received} />
      <input ref={mediaRef} type="file" multiple accept="image/*,video/*" className="hidden" onChange={received} />
      <input ref={cameraRef} type="file" accept="image/*,video/*" capture="environment" className="hidden" onChange={received} />
      <FolderInput inputRef={folderRef} onFolder={onFolder} />
      <button
        onClick={() => setOpen(true)}
        aria-label="Attach"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Attach files of any size (over ${formatBytes(MAX_ATTACHMENT_BYTES)} they are shared live from this device)`}
        className={`${ICON_BUTTON} size-[42px] text-foreground transition-transform ${open ? "rotate-45 bg-field" : ""}`}
      >
        <PlusIcon />
      </button>
      {open && (
        <Sheet label="Attach" onClose={() => setOpen(false)}>
          {item("Document", <FileIcon />, "#7f66ff", documentRef)}
          {item("Photos & videos", <ImageIcon />, "#007bfc", mediaRef)}
          {item("Camera", <CameraIcon />, "#ff2e74", cameraRef, "md:hidden")}
          {!canPickFolders() ? (
            <div className={`${SHEET_ITEM} cursor-default opacity-50 hover:bg-transparent`} aria-disabled="true">
              {folderIcon}
              Folder
              <span className="ml-auto text-[12px] text-muted">Not on iPhone or iPad</span>
            </div>
          ) : (
            <button
              className={SHEET_ITEM}
              onClick={() => {
                setOpen(false);
                if (inMacApp()) folderRef.current?.click();
                else setFolderSheet(true);
              }}
            >
              {folderIcon}
              Folder
            </button>
          )}
        </Sheet>
      )}
      {folderSheet && <FolderSheet onFolder={onFolder} onDropFolder={onDropFolder} onFiles={onFiles} onClose={() => setFolderSheet(false)} />}
    </>
  );
}

/** How many messages are drawn at first, and how many more each time the user scrolls near the top. */
const PAGE = 60;

interface RowActions {
  onOpenMedia: (message: Message) => void;
  onOpenFolder: (message: Message) => void;
  onOpenFile: (message: Message) => void;
  onShareAgain: (message: Message) => void;
  onWant: (message: Message) => void;
  /** Its words or picture were copied from the bubble: its sender may hear so. */
  onCopied: (message: Message) => void;
  onCopyChoice: (message: Message) => void;
  onReply: (message: Message) => void;
  onLongPress: (message: Message) => void;
  onOpenSender: (deviceId: string) => void;
  onToggle: (message: Message) => void;
  onOpenAlbum: (messages: Message[], startId: string) => void;
  onLongPressAlbum: (messages: Message[]) => void;
  onToggleMany: (messages: Message[]) => void;
  showMessage: (id: string) => boolean;
}

/**
 * One message in the chat. Memoized: someone typing, or any other change elsewhere, doesn't redraw the
 * hundreds of messages already shown, only the ones whose own props changed.
 */
const MessageRow = memo(function MessageRow({
  message: m,
  newDay,
  marks,
  startsRun,
  recent,
  own,
  groupLike,
  selecting,
  selected,
  highlighted,
  nameOf,
  progress,
  pinned,
  downloadUrl,
  previewUrl,
  localPreview,
  receipt,
  actions,
  deletedCount,
}: RowLook & {
  message: Message;
  progress?: Progress;
  pinned: boolean;
  downloadUrl: string;
  previewUrl: string;
  localPreview?: string;
  receipt?: Receipt;
  /** A run deleted for everyone together, drawn as this one line. */
  deletedCount?: number;
}) {
  return (
    <RowShell
      at={m.createdAt}
      newDay={newDay}
      marks={marks}
      startsRun={startsRun}
      recent={recent}
      selecting={selecting}
      selected={selected}
      highlighted={highlighted}
      // A deleted message can't be picked: there's nothing left to copy, forward or delete.
      onToggle={() => !m.deleted && !m.removed && actions.onToggle(m)}
      onHold={() => !m.deleted && !m.removed && actions.onLongPress(m)}
      label={`Select message from ${nameOf(m.senderId, m.senderName)}`}
    >
      <Bubble
        message={m}
        nameOf={nameOf}
        own={own}
        showSender={groupLike && !own && startsRun}
        progress={progress}
        pinned={pinned}
        downloadUrl={downloadUrl}
        previewUrl={previewUrl}
        localPreview={localPreview}
        onOpenMedia={() => actions.onOpenMedia(m)}
        onOpenFolder={() => actions.onOpenFolder(m)}
        onOpenFile={m.attachment && canOpenFile(m.attachment.name, m.attachment.mimeType) ? () => actions.onOpenFile(m) : undefined}
        onShareAgain={own && m.attachment?.status === "offline" && !m.attachment.folder ? () => actions.onShareAgain(m) : undefined}
        onWant={m.attachment?.status === "remote" && !m.attachment.wanted ? () => actions.onWant(m) : undefined}
        onCopied={() => actions.onCopied(m)}
        onCopyChoice={() => actions.onCopyChoice(m)}
        onReply={() => actions.onReply(m)}
        onLongPress={() => {
          // iOS may already have started selecting under the finger; clear it before the menu opens.
          window.getSelection()?.removeAllRanges();
          actions.onLongPress(m);
        }}
        onQuoteTap={actions.showMessage}
        receipt={receipt}
        avatar={rowAvatar(m, own, startsRun, groupLike, nameOf, actions)}
        deletedCount={deletedCount}
      />
    </RowShell>
  );
});

/**
 * Photos and videos sent together, drawn as one album. Memoized like MessageRow; its lists are compared
 * item by item, since they're rebuilt on every draw of the chat.
 */
const AlbumRow = memo(
  function AlbumRow({
    messages,
    caption,
    newDay,
    marks,
    startsRun,
    recent,
    own,
    groupLike,
    selecting,
    selected,
    highlighted,
    nameOf,
    progress,
    pinned,
    previewUrls,
    localPreviews,
    receipt,
    actions,
  }: RowLook & {
    messages: Message[];
    /** Text sent with the album, drawn under its tiles. */
    caption?: Message;
    progress: (Progress | undefined)[];
    pinned: boolean;
    previewUrls: string[];
    localPreviews: (string | undefined)[];
    receipt?: Receipt;
  }) {
    const m = messages[0]!;
    const senderName = nameOf(m.senderId, m.senderName);
    const picks = caption ? [...messages, caption] : messages;
    const tiles = messages.map(
      (x, i): AlbumTileData => ({
        message: x,
        src: localPreviews[i] ?? previewUrls[i]!,
        kind: tileKind(x)!,
        progress: progress[i],
        local: !!localPreviews[i],
        own,
        senderName,
      }),
    );
    return (
      <RowShell
        at={m.createdAt}
        newDay={newDay}
        marks={marks}
        startsRun={startsRun}
        recent={recent}
        selecting={selecting}
        selected={selected}
        highlighted={highlighted}
        onToggle={() => actions.onToggleMany(picks)}
        onHold={() => actions.onLongPressAlbum(picks)}
        label={`Select ${messages.length} photos and videos from ${senderName}`}
      >
        <Bubble
          // With a caption, the bubble ends in its words and time, like WhatsApp.
          message={caption ? { ...m, text: caption.text, createdAt: caption.createdAt } : m}
          nameOf={nameOf}
          own={own}
          showSender={groupLike && !own && startsRun}
          pinned={pinned}
          downloadUrl=""
          previewUrl=""
          album={{ tiles, onOpen: (id) => actions.onOpenAlbum(messages, id) }}
          onOpenMedia={() => actions.onOpenAlbum(messages, m.id)}
          onOpenFolder={() => {}}
          onReply={() => actions.onReply(m)}
          onLongPress={() => {
            window.getSelection()?.removeAllRanges();
            actions.onLongPressAlbum(picks);
          }}
          onQuoteTap={actions.showMessage}
          receipt={receipt}
          avatar={rowAvatar(m, own, startsRun, groupLike, nameOf, actions)}
        />
      </RowShell>
    );
  },
  (a, b) =>
    (Object.keys(a) as (keyof typeof a)[]).every((k) => {
      const x = a[k];
      const y = b[k];
      return Array.isArray(x) && Array.isArray(y) ? x.length === y.length && x.every((v, i) => Object.is(v, y[i])) : Object.is(x, y);
    }),
);

/** What every row is told about how to look. */
interface RowLook {
  newDay: boolean;
  /** Pairings and unpairings that happened just before this row. */
  marks?: readonly PairMark[];
  startsRun: boolean;
  /** One of the last few: it animates in. */
  recent: boolean;
  own: boolean;
  /** A group or the shared chat: senders are named, and their pictures open a private chat. */
  groupLike: boolean;
  selecting: boolean;
  selected: boolean;
  /** The current search match. */
  highlighted: boolean;
  nameOf: (id: string | undefined, fallback: string) => string;
  actions: RowActions;
}

/** A pairing or unpairing, as a chip among the messages. */
interface PairMark {
  key: string;
  kind: PairEvent["kind"];
  text: string;
}

/** What a pairing or history request says in the chat; [name] is the other device. */
function pairEventText(e: PairEvent, name: string): string | undefined {
  const messages = (n = 0) => `${n} message${n === 1 ? "" : "s"}`;
  switch (e.kind) {
    case "paired": return `Paired with ${name}`;
    case "unpaired": return "Unpaired";
    case "history-asked": return `You asked ${name} for your chat history`;
    case "history-allowed": return `${name} is sending your chat history`;
    case "history-restored": return `${name} sent your chat history · ${e.count ? `${messages(e.count)} new` : "nothing new"}`;
    case "history-empty": return `${name} had no chat history to send`;
    case "history-declined": return `${name} declined to send your chat history`;
    case "history-asked-by": return `${name} asked for your chat history`;
    case "history-sent": return `You sent your chat history to ${name} · ${messages(e.count)}`;
    case "history-refused": return `You declined ${name}'s history request`;
    default: return undefined;
  }
}

/** The marks for any of an album's messages, or none (kept undefined so the memoized row isn't redrawn). */
const marksFor = (before: ReadonlyMap<string, PairMark[]>, ids: readonly string[]) => {
  const marks = ids.flatMap((id) => before.get(id) ?? []);
  return marks.length ? marks : undefined;
};

/**
 * Notes in a row among the messages, oldest first. One shows as it is; more fold into the newest with "and N more",
 * so asking again and again never crowds out the messages. A tap unfolds them, and a tap on them folds them again.
 * Keyed by its newest note where it's drawn, so a note joining the run folds it again.
 */
function PairMarks({ marks }: { marks: readonly PairMark[] }) {
  const [open, setOpen] = useState(false);
  if (marks.length > 1 && !open) {
    const mark = marks[marks.length - 1]!;
    return (
      <button onClick={() => setOpen(true)} aria-expanded={false} className={`${MARK} cursor-pointer text-muted`}>
        <MarkIcon kind={mark.kind} />
        <span className="truncate">
          {mark.text}
          <span className="font-semibold text-chip-on-ink"> · and {marks.length - 1} more</span>
        </span>
      </button>
    );
  }
  const list = marks.map((mark) => (
    <p key={mark.key} className={`${MARK} text-muted`}>
      <MarkIcon kind={mark.kind} />
      <span className="truncate">{mark.text}</span>
    </p>
  ));
  if (marks.length === 1) return list;
  return (
    <div onClick={() => setOpen(false)} className="cursor-pointer">
      {list}
      <button onClick={() => setOpen(false)} aria-expanded className={`${MARK} font-semibold text-chip-on-ink`}>
        Show less
      </button>
    </div>
  );
}

const MARK = "mx-auto mb-3 mt-1 flex w-fit max-w-full items-center gap-1.5 rounded-full bg-panel/85 px-3 py-1 text-center text-[12px] backdrop-blur";

function MarkIcon({ kind }: { kind: PairMark["kind"] }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      {kind.startsWith("history") ? (
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2" />
      ) : kind === "paired" ? (
        <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
      ) : (
        <path d="M17 7l3-3M4 20l3-3M9 4v2M4 9h2M15 20v-2M20 15h-2M10.5 13.5 7 17a3.5 3.5 0 0 1-5-5l3.5-3.5M13.5 10.5 17 7a3.5 3.5 0 0 0-5-5L8.5 5.5" />
      )}
    </svg>
  );
}

/** A row's spacing, its day divider, and while picking, its checkbox over the whole row. */
function RowShell({
  at,
  newDay,
  marks,
  startsRun,
  recent,
  selecting,
  selected,
  highlighted,
  onToggle,
  onHold,
  label,
  children,
}: {
  at: number;
  newDay: boolean;
  marks?: readonly PairMark[];
  startsRun: boolean;
  recent: boolean;
  selecting: boolean;
  selected: boolean;
  highlighted: boolean;
  onToggle: () => void;
  /** Press and hold the empty space beside the bubble: picks it, like holding the bubble. */
  onHold: () => void;
  label: string;
  children: ReactNode;
}) {
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number }>(undefined);
  /** Holding the bubble itself is the bubble's own gesture; while picking, a tap already picks. */
  const onRowSpace = (e: React.SyntheticEvent) => !selecting && !(e.target as Element).closest("[data-bubble], button, a, input");
  const hold = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || !onRowSpace(e)) return;
      press.current = {
        x: e.clientX,
        y: e.clientY,
        timer: setTimeout(() => {
          navigator.vibrate?.(10);
          onHold();
        }, LONG_PRESS_MS),
      };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const p = press.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) clearTimeout(p.timer);
    },
    onPointerUp: () => clearTimeout(press.current?.timer),
    onPointerCancel: () => clearTimeout(press.current?.timer),
    onContextMenu: (e: React.MouseEvent) => {
      if (!onRowSpace(e)) return;
      e.preventDefault();
      onHold();
    },
  };
  return (
    <div className={`${startsRun ? "mt-4" : "mt-1.5"} ${recent ? "message-in" : ""}`}>
      {marks && <PairMarks key={marks[marks.length - 1]!.key} marks={marks} />}
      {newDay && (
        <p className="mx-auto mb-3 mt-1 w-fit rounded-full bg-panel/85 px-3 py-1 text-center text-[11px] font-medium tracking-wider text-muted uppercase backdrop-blur">
          {formatDay(at)}
        </p>
      )}
      <div {...hold} className={`relative rounded-lg transition-colors ${selecting ? "cursor-pointer" : ""} ${selected ? "bg-accent/15" : highlighted ? "bg-accent/30" : ""}`}>
        {selecting && (
          <>
            <span className="absolute -right-7 top-1/2 z-10 -translate-y-1/2">
              <PickMark on={selected} />
            </span>
            <button onClick={onToggle} aria-pressed={selected} aria-label={label} className="absolute inset-y-0 left-0 -right-7 z-20" />
          </>
        )}
        {children}
      </div>
    </div>
  );
}

/** Like WhatsApp: the sender's picture beside the first message of their run, the rest lined up under it. */
function rowAvatar(
  m: Message,
  own: boolean,
  startsRun: boolean,
  groupLike: boolean,
  nameOf: (id: string | undefined, fallback: string) => string,
  actions: RowActions,
) {
  if (own) return undefined;
  if (!startsRun) return <span className="block size-8 shrink-0" />;
  const name = nameOf(m.senderId, m.senderName);
  // In a group it opens a private chat with them; in a private chat you're already there.
  return groupLike && m.senderId ? (
    <button
      onClick={() => actions.onOpenSender(m.senderId!)}
      aria-label={`Message ${name}`}
      title={`Message ${name}`}
      className="block shrink-0 rounded-full transition-opacity hover:opacity-80"
    >
      <Avatar name={name} seed={m.senderId} />
    </button>
  ) : (
    <Avatar name={name} seed={m.senderId ?? m.senderName} />
  );
}

/**
 * What's pasted can be longer than a message is allowed to be. Rather than letting it into the box to fail on
 * send, it's offered as a file here: a file has no limit, and the words still open in LANDrop's viewer.
 */
function LongPasteSheet({ text, onConfirm, onClose }: { text: string; onConfirm: () => void; onClose: () => void }) {
  const json = parseJson(text) !== undefined;
  return (
    <Sheet label="Paste as a file" onClose={onClose}>
      <div className="px-6 pb-2 pt-2">
        <h2 className="text-[17px] font-medium">Send what you pasted as a file?</h2>
        <p className="mt-1 text-[14px] text-muted">
          {formatBytes(text.length)} of {json ? "JSON" : "text"} is more than a message holds ({Math.round(MAX_TEXT_LENGTH / 1024)} KB). As a file there&rsquo;s
          no limit, and it still opens here without leaving LANDrop.
        </p>
      </div>
      <div className="flex justify-end gap-2 px-4 pt-2">
        <button onClick={onClose} className={TEXT_BUTTON}>
          Cancel
        </button>
        <button onClick={onConfirm} className={FILLED_BUTTON} autoFocus>
          Send as a file
        </button>
      </div>
    </Sheet>
  );
}
