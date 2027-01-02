"use client";

import { parseJson } from "./json-viewer";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { MAX_ATTACHMENT_BYTES, bubbleThumbPx, MAX_TEXT_LENGTH, isAvailable, isPhoneGroupChat, previewKind, type Message, type PairEvent, type SharedClip } from "@landrop/protocol";
import { Bubble, LONG_PRESS_MS, SearchWords, TIME_GAP_MS, movingName } from "./bubble";
import type { AlbumTileData } from "./album";
import { groupAlbums, tileKind, type ChatItem } from "./albums";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChatAvatar, type ChatKind } from "./chat-list";
import { AttachSheet } from "./attach-sheet";
import { ClipboardPicker, hasClipboard, type ClipPick } from "./clipboard-picker";
import { PickedTray } from "./picked-tray";
import { MiniPlayer, stopNow, useNowPlaying } from "./voice";
import { CopyOfferCard, type CopyOffer } from "./copy-offer";
import { MentionSuggestions, Mentions, composerMentions, mentionMatches, type MentionsHere } from "./mentions";
import { mentionTyped, type Mentionable } from "@landrop/protocol/mentions";
import type { Receipt } from "./receipts";
import { SelectionBar, type SelectionActions } from "./selection";
import { useProgress, useProgressOf } from "./progress";
import {
  Avatar,
  Marquee,
  BackIcon,
  HistoryIcon,
  PeopleIcon,
  BottomSheet,
  CameraIcon,
  ChevronIcon,
  CloseIcon,
  StreamIcon,
  DropdownMenu,
  FILLED_BUTTON,
  FileIcon,
  ImageIcon,
  LinkOffIcon,
  LockIcon,
  MicIcon,
  MusicIcon,
  ClipboardIcon,
  FolderIcon,
  PinIcon,
  PlayIcon,
  QrIcon,
  SHEET_ITEM,
  TickIcon,
  PlusIcon,
  SearchIcon,
  TEXT_BUTTON,
  SendIcon,
  Sheet,
  Spinner,
  RoundPickMark,
  colourFor,
  formatBytes,
  formatDay,
  formatTime,
  textAsFile,
  EditIcon,
  ReplyIcon,
  VideoIcon,
  WifiIcon,
} from "./ui";
import { SEEN_STREAMS_KEY, useSeenEdits } from "./seen-edits";
import { Appear, Foldable, Stack } from "./fold";
import { VideoStill } from "./video-still";
import { readFromSender } from "./lounge";
import { streamedPreviewCap } from "./settings";
import { useDraft } from "./drafts";
import { useTypistsIn } from "./typing";
import { SEARCH_CAP } from "@landrop/protocol";
import { matchLabel, searchLoaded, totalOf, type ChatSearcher, type Found } from "./chat-search";
import { ReactionBar, ReactionsSheet, myReaction } from "./reactions";
import { ComposerEmojiButton, EmojiPopover } from "./emoji-picker";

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
/** Whole characters as they're seen: an emoji (even one built of several, like a family or a skin tone) is one. */
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const lastGrapheme = (text: string) => {
  let last = "";
  for (const { segment } of graphemes.segment(text)) last = segment;
  return last;
};

function LetterByLetter({ text }: { text: string }) {
  // Starts empty, so a draft that appears in one go still types itself out.
  const [shown, setShown] = useState("");
  useEffect(() => {
    const behind = text.length - shown.length;
    if (shown === text) return;
    const typed = text.startsWith(shown) && behind <= 40;
    // One whole character at a time: half an emoji draws as nothing.
    const next = () => shown + (graphemes.segment(text.slice(shown.length))[Symbol.iterator]().next().value?.segment ?? "");
    const timer = setTimeout(() => setShown(typed ? next() : text), typed ? 35 : 0);
    return () => clearTimeout(timer);
  }, [text, shown]);
  // The newest letter eases in; the rest is plain text, so long drafts stay cheap.
  const newest = lastGrapheme(shown);
  return (
    <>
      {shown.slice(0, shown.length - newest.length)}
      {shown && (
        <span key={shown.length} className="letter-in">
          {newest}
        </span>
      )}
      <span aria-hidden className="caret" />
    </>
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
  /** Anyone typing, in the header in place of the subtitle (in the accent): "typing…" or "Sam is typing…". */
  typingStatus?: string;
  /** A chat with a paired laptop: what only those chats can do. */
  paired?: PairedChat;
  /** A group of paired devices this computer left: read only, until it's deleted. */
  left?: { onDelete: () => void; /** Who removed this computer, when it didn't leave by itself. */ by?: string };
  /** A group of paired devices: who its creator removed, oldest first, shown among the messages as pairings are. */
  events?: readonly PairEvent[];
  /** Says who can read it in place of what its kind says, on the card atop the chat (the browser guest page's). */
  scope?: { icon: ReactNode; title: string; body: string };
  /** A browser guest this computer hosts: Remove, until they're removed; then "<name> was removed" in place of the box. */
  guest?: { onRemove?: () => void; removed?: boolean };
}

export interface PairedChat {
  /** Either side unpaired: the history stays readable, nothing can be sent. */
  unpaired: boolean;
  /** A history asked of the other device: how much has come; no total while it's still waiting for an answer. */
  restoring?: { got: number; total?: number };
  /** Stops waiting for that history, as the phones' ✕ does: what came stays. */
  onStopHistory: () => void;
  /**
   * The last way left, offered only when every other has failed: a paired phone never reached on this Wi-Fi scans
   * this computer's code, and both find each other from there.
   */
  onShowCode?: () => void;
  /** It shows offline: Restore connection, for it (this computer's own window only). */
  onRestore?: () => void;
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
  typingIn,
  messages,
  selfId,
  nameOf,
  urls,
  composer,
  onBack,
  onGroupInfo,
  onLoungeInfo,
  onShowFiles,
  onShowTrash,
  onLeaveGroup,
  onClearChat,
  onOpenMedia,
  onOpenFolder,
  onOpenFile,
  onShareAgain,
  onWant,
  onRetry,
  onStream,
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
  joined,
  mentions,
  wifi,
  pages,
  search: searcher,
  clipboard,
  headerAction,
  menu,
  filesOnSender,
  reactions,
}: {
  chat: OpenChat;
  /** Others' live drafts (with Live typing on) and what they've picked to send, as they change. */
  /** The chats whose typists' live drafts show at the bottom; none for a past Wi-Fi's Lounge. */
  typingIn?: string[];
  messages: Message[];
  selfId?: string;
  nameOf: (id: string | undefined, fallback: string) => string;
  urls: (messageId: string) => { download: string; preview: string; thumb: string; sized: (px: number) => string };
  composer: {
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
    /** To paired phones that play streams: Copy or Stream for everything picked, instead of each file's switch. */
    way?: { stream: boolean; choose: (stream: boolean) => void };
    chooseFiles: (files: File[]) => void;
    cancelReply: () => void;
    /** Sends what's typed and picked, plus `extra` files (a voice message). */
    send: (extra?: File[]) => void;
    /** Sends a 👋 on its own, leaving the box be: Say hi in an empty chat. */
    wave: () => void;
    notice: (text: string) => void;
    /** Something just copied in another app, to send in a tap (the laptop app's window only). */
    offer?: CopyOffer;
  };
  /** Leaves the chat: back to the list on phones, the welcome screen on computers. None where there's nowhere to go back to. */
  onBack?: () => void;
  /** Beside the search button in the header: the guest page's Developer mode switch. */
  headerAction?: ReactNode;
  /** The chat menu's items in place of a chat's own; none, no menu. */
  menu?: { label: string; onSelect: () => void; danger?: boolean }[];
  /** Others' files stay on their sender and are read from there: View and Save on each file's card, as the phones show them. */
  filesOnSender?: { onSave: (message: Message) => void };
  /** A group's members, name and settings. */
  onGroupInfo: () => void;
  /** The Wi-Fi Lounge's name, members, media and settings. */
  onLoungeInfo: () => void;
  /** Everything shared in the chat: photos, videos and files. */
  onShowFiles: () => void;
  /** Deleted for me: what you deleted for yourself here, to put back. Not in your own chat, where deleting is for good. */
  onShowTrash?: () => void;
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
  /** Your own files that didn't finish sending (one, or an album's): send them again. */
  onRetry: (messages: Message[]) => void;
  /** Files streamed between paired devices: save copies of ones streamed here, or stop or start sharing your own. */
  onStream: (messages: Message[], what: "keep" | "stop" | "share") => Promise<void>;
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
  /** Opens an album's view at one of its items, or with `item`, that item full screen, as the phones do. */
  onOpenAlbum: (messages: Message[], startId: string, item?: boolean) => void;
  /** Press and hold on an album: the album's actions. */
  onLongPressAlbum: (messages: Message[]) => void;
  /** The chat's pinned message, shown as a banner under the header. */
  pinned?: { id: string; sender: string; preview: string; onUnpin: () => void };
  /** This chat is pinned to the top of the list. */
  chatPinned: boolean;
  onTogglePinChat: () => void;
  /** In the Wi-Fi Lounge: someone who just came, shown under the header for a few seconds; it opens their profile. */
  joined?: { id: string; name: string; onOpen: () => void };
  /** A group's or the Lounge's @mentions; absent in other chats. Kept the same object while nothing in it changes. */
  mentions?: MentionsHere;
  /**
   * The Wi-Fi Lounge on this computer's own window: whose Wi-Fi's messages show, and the pick of another. Another
   * Wi-Fi's (`current` false) is read only: no box to write in.
   */
  /** `all`: every Wi-Fi's Lounge shown together, this one's among them. */
  wifi?: { name: string; current: boolean; all?: boolean; loading?: boolean; onOpen: () => void };
  /**
   * The chat read a page at a time (chat-pages.ts): `older`, there's more above what's here; `newer`, what's here stops
   * short of the newest. Each `on…` reads the next page that way; onAround reads around a message not loaded.
   */
  pages?: { older: boolean; newer: boolean; onOlder: () => void; onNewer: () => void; onAround: (id: string) => Promise<boolean>; onNewest: () => void };
  /** Search in the whole chat on the host (chat-search.ts); without it, search looks in what's loaded, all of a chat here. */
  search?: ChatSearcher;
  /** The clips shared on this Wi-Fi and where a shared picture is fetched from, for the + sheet's Clipboard picker. */
  clipboard?: { clips: SharedClip[]; pictureUrl: (id: string) => string };
  /**
   * Reacting to messages: `react` sets this device's reaction (null takes it back); `can` says whether a message can be
   * reacted to here. Without it, no reactions are offered (their chips still show).
   */
  reactions?: { react: (message: Message, emoji: string | null) => void; can: (message: Message) => boolean };
  /** Set while messages are picked: which are, and what can be done with them. */
  selection?: SelectionActions & {
    ids: ReadonlySet<string>;
    onToggle: (message: Message) => void;
    /** An album's one checkbox: picks all of it, or, when all are picked, none. */
    onToggleMany: (messages: Message[]) => void;
    onCancel: () => void;
  };
}) {
  // Read each time the chat draws, so a size just picked in Settings applies when it's back.
  const previewCap = streamedPreviewCap();
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  /** Whether the view stays at the newest message as the chat grows: until the user scrolls up. */
  const atBottomRef = useRef(true);
  const { files, replyTo, editing } = composer;
  // Read here, letter by letter, so a live draft redraws this chat alone and never the whole app.
  const liveDrafts = useTypistsIn(typingIn)
    .filter(([id, t]) => id !== selfId && (t.draft || t.attachments))
    .map(([id, t]) => ({ id, name: nameOf(id, "Someone"), ...t }));
  const text = useDraft(chat.id);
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
  /** Whether the message box is being typed in: a copy is then offered as a pill to paste, else as a card to send. */
  const [focused, setFocused] = useState(false);
  /** The floating footer (typing, offers, the message box) and the paste pill in it, measured: the messages clear them. */
  const footerRef = useRef<HTMLDivElement>(null);
  const [footerH, setFooterH] = useState(0);
  const [pasteH, setPasteH] = useState(0);
  useLayoutEffect(() => {
    const el = footerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setFooterH(el.offsetHeight));
    observer.observe(el);
    setFooterH(el.offsetHeight);
    return () => observer.disconnect();
  }, []);
  /** A photo or video quoted in the box: its small picture, a video's first frame. */
  const quoteThumb = (m: Message): QuoteThumbData | undefined => {
    const a = m.attachment;
    if (!a) return undefined;
    const kind = previewKind(a);
    const local = localPreviews[m.id];
    if (kind === "image") return local || isAvailable(a) ? { src: local ?? urls(m.id).preview } : a.thumb ? { src: a.thumb } : undefined;
    if (kind === "video") return a.thumb ? { src: a.thumb, video: true } : local || isAvailable(a) ? { src: local ?? urls(m.id).preview, video: true, frame: true } : undefined;
    return undefined;
  };
  /** A quoted message, as its quote in a bubble shows it: its kind's mark and small picture, and whether it's yours. */
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const quoteOf = (id: string): QuotedLook | undefined => {
    const q = byId.get(id);
    if (!q) return undefined;
    const thumb = q.deleted ? undefined : quoteThumb(q);
    return { icon: q.deleted ? undefined : quotedIcon(q.attachment, 14), thumb: thumb && <QuoteThumb thumb={thumb} />, self: q.senderId === selfId };
  };
  // Rows ask for their quote while they draw, before the effect below runs, so this one is kept current during render.
  const quoteLook = useRef(quoteOf);
  quoteLook.current = quoteOf;
  /** An emoji picked in the composer's picker goes in at the caret (over what's selected), the caret after it. */
  // Each send closes the emoji sheet: what was picked has gone, so the chat comes back into view.
  const [sends, setSends] = useState(0);
  const send = () => {
    composer.send();
    setSends((n) => n + 1);
  };
  function insertEmoji(emoji: string) {
    const field = fieldRef.current;
    const start = field?.selectionStart ?? text.length;
    const end = field?.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    if (next.length > MAX_TEXT_LENGTH) return;
    composer.setText(next);
    const at = start + emoji.length;
    setCursor(at);
    requestAnimationFrame(() => {
      if (!fieldRef.current) return;
      // Not on a phone, where focusing would bring the keyboard up over the picker.
      if (!touch()) fieldRef.current.focus();
      fieldRef.current.setSelectionRange(at, at);
    });
  }
  /** The Clipboard picker from the + sheet is open. */
  const [clipPicking, setClipPicking] = useState(false);
  /**
   * An entry chosen in the Clipboard picker goes into the box, not straight out: words join the draft (after a space
   * when there's some already) with the box focused at their end; a picture joins what's picked, as a pasted one does.
   */
  function pickClip(pick: ClipPick) {
    if ("text" in pick) {
      const next = text.trim() ? `${text} ${pick.text}` : pick.text;
      composer.setText(next);
      requestAnimationFrame(() => {
        fieldRef.current?.focus();
        fieldRef.current?.setSelectionRange(next.length, next.length);
      });
      return;
    }
    void pick.picture().then((file) => (file ? composer.chooseFiles([file]) : composer.notice("That picture is no longer available")));
  }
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
   * Search in this chat: what's typed, what was last searched for (Enter or the search button; typing alone never moves
   * the chat), and which match is shown, counted from the newest (0), as on the phones. `count`, how many match, up to
   * SEARCH_CAP, and `counts` per chat, undefined while they're looked for; `hit`, the match shown. Undefined when not searching.
   */
  const [searching, setSearch] = useState<{ chatId: string; query: string; searched: string; match: number; count?: number; counts?: number[]; hit?: Found }>();
  // A search belongs to the chat it was started in; another chat opens without one.
  const search = searching?.chatId === chat.id ? searching : undefined;
  const currentMatch = search?.hit?.id;
  /** Answers for a search or a step no longer asked for (another search, a closed one, another chat) are dropped. */
  const searchAsked = useRef(0);
  /** A step on its way: another press waits for it rather than stepping from the same match again. */
  const stepping = useRef(false);
  const messagesNow = useRef(messages);
  messagesNow.current = messages;
  const searchIn = () => searcher ?? searchLoaded(messagesNow.current);
  /** A message asked for before it was drawn: shown once it is. */
  const pendingJump = useRef<{ id: string; smooth: boolean }>(undefined);
  /** A message asked for that wasn't loaded: gone to once its page is. */
  const pendingPage = useRef<string>(undefined);

  /** Searches the whole chat for what's typed, starting on the newest match as WhatsApp does; older ones are up. */
  const runSearch = () => {
    if (!search) return;
    const q = search.query.trim();
    const asked = ++searchAsked.current;
    stepping.current = false;
    setSearch({ chatId: search.chatId, query: search.query, searched: search.query, match: 0 });
    if (!q) return;
    const where = searchIn();
    void (async () => {
      const counts = await where.count(q);
      const first = totalOf(counts) ? await where.step(q, counts, undefined, true) : undefined;
      if (asked !== searchAsked.current) return;
      setSearch((s) => s && { ...s, counts, count: first ? totalOf(counts) : 0, hit: first });
    })().catch(() => asked === searchAsked.current && setSearch((s) => s && { ...s, counts: [], count: 0 }));
  };
  /** The next match older or newer than the one shown; past the last older one, the count is known exactly. */
  const step = (older: boolean) => {
    const s = search;
    if (!s?.hit || !s.counts || stepping.current) return;
    const asked = searchAsked.current;
    stepping.current = true;
    void searchIn()
      .step(s.searched.trim(), s.counts, s.hit, older)
      .then((next) => {
        if (asked !== searchAsked.current) return;
        if (!next) {
          if (older) setSearch((x) => x && { ...x, count: x.match + 1 });
          return;
        }
        setSearch((x) => x && { ...x, hit: next, match: x.match + (older ? 1 : -1) });
      })
      .catch(() => {})
      .finally(() => (stepping.current = false));
  };
  const canOlder = search?.count !== undefined && (search.count >= SEARCH_CAP || search.match < search.count - 1);
  const canNewer = !!search && search.match > 0;
  const closeSearch = () => {
    searchAsked.current++;
    setSearch(undefined);
  };

  /**
   * Whether the newest messages are in view (for the way back down), and the newest that was when you were last there:
   * what's come from them since is counted on it. Kept per chat, so another opens at its newest.
   */
  const [bottom, setBottom] = useState({ chatId: chat.id, at: true, seenUpTo: Infinity });
  const atBottom = bottom.chatId !== chat.id || bottom.at;
  const nowPlaying = useNowPlaying();
  // The one playing stops with the chat it's in, and when its message is deleted.
  useEffect(() => () => stopNow(), [chat.id]);
  const playingHere = useRef<string>(undefined);
  useEffect(() => {
    const id = nowPlaying?.id;
    const m = id ? byId.get(id) : undefined;
    if (m && !m.deleted && !m.removed) playingHere.current = id;
    else if (id && id === playingHere.current) stopNow();
  }, [nowPlaying?.id, byId]);
  /** An empty chat you can write in: it offers a wave. */
  const canWave = messages.length === 0 && !(wifi && !wifi.current) && !chat.left && !chat.paired?.unpaired;
  const newBelow = atBottom ? 0 : messages.filter((m) => m.createdAt > bottom.seenUpTo && m.senderId !== selfId).length;
  const latest = useRef({ chatId: chat.id, newestAt: Infinity });
  /** The day of the topmost message, floating at the top while scrolling and a moment after. */
  const [floating, setFloating] = useState<{ at?: number; shown: boolean }>({ shown: false });
  const dayAt = useRef<{ byId: Map<string, Message>; frame: number; timer?: ReturnType<typeof setTimeout>; userAt: number }>({ byId: new Map(), frame: 0, userAt: 0 });
  useLayoutEffect(() => {
    latest.current = { chatId: chat.id, newestAt: messages[messages.length - 1]?.createdAt ?? 0 };
    dayAt.current.byId = byId;
  });
  /** When this chat was opened: the rest of it landing just after snaps to the newest, later ones glide there. */
  const openedAt = useRef(0);
  // Open at the newest message.
  useLayoutEffect(() => {
    openedAt.current = Date.now();
    atBottomRef.current = true;
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [chat.id]);
  // A new message at the bottom, as on the phones: followed if you're already there or sent it; else the way down counts it.
  const newest = messages[messages.length - 1];
  // Only one that came after it: a page read or let go at either end changes the last loaded without anything new.
  const followed = useRef<{ chatId: string; at: number }>({ chatId: "", at: 0 });
  const newerRef = useRef(false);
  newerRef.current = !!pages?.newer;
  useLayoutEffect(() => {
    const was = followed.current;
    const later = !!newest && (was.chatId !== chat.id || newest.createdAt > was.at);
    if (newest && (later || was.chatId !== chat.id)) followed.current = { chatId: chat.id, at: newest.createdAt };
    if (!newest || !later || pages?.newer || !(atBottomRef.current || newest.senderId === selfId)) return;
    atBottomRef.current = true;
    const scroller = scrollerRef.current!;
    if (Date.now() - openedAt.current < 2000) scroller.scrollTop = scroller.scrollHeight;
    else scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new newest message
  }, [newest?.id]);
  // The message box growing or shrinking (a reply, picked files, more lines) keeps the newest message just above it.
  useLayoutEffect(() => {
    if (atBottomRef.current) scrollerRef.current!.scrollTop = scrollerRef.current!.scrollHeight;
  }, [footerH]);
  /** Back to the newest: from far up it lands near the bottom first, then glides the rest. */
  function toNewest() {
    // Scrolled so far back that the newest were let go: they're read again, and the chat follows them down.
    if (pages?.newer) {
      atBottomRef.current = true;
      return pages.onNewest();
    }
    const scroller = scrollerRef.current!;
    const far = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > scroller.clientHeight * 6;
    if (far) scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight * 3;
    atBottomRef.current = true;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
  }

  // Photos and videos finish loading after the chat opens and grow, pushing the newest message out
  // of view; so does the phone keyboard opening. Stay at the bottom unless the user scrolled up.
  useEffect(() => {
    const scroller = scrollerRef.current!;
    let height = scroller.clientHeight;
    const onScroll = () => {
      // The keyboard opening shrinks the list and the browser shifts it while it settles: that isn't the user scrolling up.
      if (scroller.clientHeight !== height) return;
      const at = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
      // Rows drawn as they come into view are measured, and the chat is kept in place as they are: that isn't the user
      // scrolling up either. Only their own scrolling leaves the newest.
      if (!at && atBottomRef.current && Date.now() - dayAt.current.userAt > 1000) return void (scroller.scrollTop = scroller.scrollHeight);
      // The end of what's loaded isn't the newest while newer pages are still to read.
      atBottomRef.current = at && !newerRef.current;
      const { chatId, newestAt } = latest.current;
      setBottom((b) => (at ? { chatId, at, seenUpTo: newestAt } : b.chatId === chatId && !b.at ? b : { chatId, at, seenUpTo: b.chatId === chatId ? b.seenUpTo : newestAt }));
      // The topmost message's day, read once a frame; not for the jump to the newest as a chat opens.
      const day = dayAt.current;
      if (Date.now() - openedAt.current < 600 || Date.now() - day.userAt > 1000) return;
      cancelAnimationFrame(day.frame);
      day.frame = requestAnimationFrame(() => {
        const top = scroller.getBoundingClientRect().top + 8;
        const rows = contentRef.current?.querySelectorAll<HTMLElement>("[id^='message-']") ?? [];
        const row = [...rows].find((el) => el.getBoundingClientRect().bottom > top);
        const m = row && day.byId.get(row.id.slice("message-".length));
        if (m) setFloating({ at: m.createdAt, shown: true });
      });
      clearTimeout(day.timer);
      day.timer = setTimeout(() => setFloating((f) => ({ ...f, shown: false })), 1200);
    };
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) scroller.scrollTop = scroller.scrollHeight;
      height = scroller.clientHeight;
    });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    // Only your own scrolling (a wheel, a finger, the scrollbar, the keys) floats the day; the chat keeping its newest in
    // view as things load doesn't.
    const byUser = () => void (dayAt.current.userAt = Date.now());
    const userEvents = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    for (const type of userEvents) scroller.addEventListener(type, byUser, { passive: true });
    observer.observe(scroller);
    observer.observe(contentRef.current!);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      for (const type of userEvents) scroller.removeEventListener(type, byUser);
      observer.disconnect();
    };
  }, []);

  /**
   * The reaction bar open over a bubble, the full picker opened from its ➕, or the Reactions sheet of a message: held
   * here, outside the list, so none of them redraws a message.
   */
  const [reacting, setReacting] = useState<{ message: Message; bubble: HTMLElement; point?: { x: number; y: number } }>();
  const [reactPicking, setReactPicking] = useState<{ message: Message; at: DOMRect; own: boolean }>();
  const [reactionsOf, setReactionsOf] = useState<string>();
  /** Reacts, and ends a pick the press and hold that opened the bar started on that message alone. */
  const react = (m: Message, emoji: string | null) => {
    reactions?.react(m, emoji);
    if (selection?.ids.size === 1 && selection.ids.has(m.id)) selection.onCancel();
  };
  const canReact = useRef((m: Message) => !!reactions?.can(m));
  canReact.current = (m: Message) => !!reactions?.can(m);
  const onReactAt = (m: Message, bubble: HTMLElement, point?: { x: number; y: number }) => {
    if (!reactions?.can(m)) return;
    setReactPicking(undefined);
    setReacting({ message: m, bubble, point });
  };

  // Rows only redraw when their own message changes, so their handlers are read at call time, never stale.
  const handlers = useRef<RowActions>(undefined!);
  useLayoutEffect(() => {
    handlers.current = { onReactAt, onOpenReactions: setReactionsOf, canReact: (m) => canReact.current(m), onOpenMedia, onOpenFolder, onOpenFile, onShareAgain, onWant, onSave: (m) => filesOnSender?.onSave(m), onRetry, onStream, onCopied, onCopyChoice, onReply, onLongPress, onOpenSender, onToggle: (m) => selection?.onToggle(m), onOpenAlbum, onLongPressAlbum, onToggleMany: (ms) => selection?.onToggleMany(ms), showMessage, quoteOf: quoteLook.current };
  });

  const [rowActions] = useState<RowActions>(() => ({
    onReactAt: (m, bubble, point) => handlers.current.onReactAt(m, bubble, point),
    onOpenReactions: (id) => handlers.current.onOpenReactions(id),
    // Asked while rows draw, before the effect above runs: read from the ref kept current during render.
    canReact: (m) => canReact.current(m),
    onOpenMedia: (m) => handlers.current.onOpenMedia(m),
    onOpenFolder: (m) => handlers.current.onOpenFolder(m),
    onOpenFile: (m) => handlers.current.onOpenFile(m),
    onShareAgain: (m) => handlers.current.onShareAgain(m),
    onWant: (m) => handlers.current.onWant(m),
    onSave: (m) => handlers.current.onSave(m),
    onRetry: (ms) => handlers.current.onRetry(ms),
    onStream: (ms, what) => handlers.current.onStream(ms, what),
    onCopied: (m) => handlers.current.onCopied(m),
    onCopyChoice: (m) => handlers.current.onCopyChoice(m),
    onReply: (m) => handlers.current.onReply(m),
    onLongPress: (m) => handlers.current.onLongPress(m),
    onOpenSender: (id) => handlers.current.onOpenSender(id),
    onToggle: (m) => handlers.current.onToggle(m),
    onOpenAlbum: (ms, id, item) => handlers.current.onOpenAlbum(ms, id, item),
    onLongPressAlbum: (ms) => handlers.current.onLongPressAlbum(ms),
    onToggleMany: (ms) => handlers.current.onToggleMany(ms),
    showMessage: (id) => handlers.current.showMessage(id),
    quoteOf: (id) => quoteLook.current(id),
  }));

  // Photos and videos sent together are drawn as one album; regrouped only when the messages change.
  const items = useMemo(() => groupAlbums(messages), [messages]);
  // An album is keyed by its pick, so the one shown while sending and the one sent are the same row, never drawn
  // afresh; a pick split in two by a message between keeps its first message's id for the second part.
  const keys = useMemo(() => {
    const seen = new Set<string>();
    return items.map((item) => {
      if (item.kind === "message") return item.message.id;
      const pick = item.messages[0]!.albumId;
      return pick && !seen.has(pick) ? (seen.add(pick), pick) : item.messages[0]!.id;
    });
  }, [items]);
  /** Each message's row, counting the card at the top as the first: an album's photos and a caption share theirs. */
  const rowOf = useMemo(() => {
    const rows = new Map<string, number>();
    items.forEach((item, i) => {
      const ms = item.kind === "message" ? [item.message] : item.messages;
      for (const m of item.kind !== "deleted" && item.caption ? [...ms, item.caption] : ms) rows.set(m.id, i + 1);
    });
    return rows;
  }, [items]);
  // Only the rows on screen and a few either side are drawn, however long the chat: a long chat full of photos would
  // otherwise keep every one of them in the page. Each is measured as it's drawn.
  // React Compiler isn't on in this app; were it, it would leave this component as it is rather than memoize it wrongly.
  // eslint-disable-next-line react-hooks/incompatible-library
  const list = useVirtualizer({
    count: items.length + 1,
    getScrollElement: () => scrollerRef.current,
    estimateSize: () => 96,
    overscan: 8,
    getItemKey: (i) => (i === 0 ? "scope" : keys[i - 1]!),
  });
  // A row above what's on screen coming out taller or shorter than thought moves everything under it. The browser keeps
  // what's on screen in place itself, inside its own layout, where it can; elsewhere the chat is moved back by as much,
  // from where it is now (the list's own correction goes from where it last heard it was, losing scrolling since).
  list.shouldAdjustScrollPositionOnItemSizeChange = (item, delta) => {
    const scroller = scrollerRef.current;
    if (scroller && !keepsPlace && item.start < scroller.scrollTop) scroller.scrollTop += delta;
    return false;
  };
  const drawn = list.getVirtualItems();
  // A page read above moves every row down by its height, and the rows on screen are drawn afresh at their new places,
  // so the browser can't keep your place itself: the message at the top stays exactly where it was on screen.
  const topRow = useRef<{ key: string | number | bigint; start: number; offset: number }>(undefined);
  useLayoutEffect(() => {
    const was = topRow.current;
    const scroller = scrollerRef.current;
    if (!was || !scroller) return;
    const index = list.measurementsCache.findIndex((m) => m.key === was.key);
    const now = list.measurementsCache[index];
    // Only when it moved: a new message below, or the chat following it down, leaves it where it is.
    if (now && Math.abs(now.start - was.start) > 1) scroller.scrollTop = now.start - was.offset;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the rows change
  }, [keys]);
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const top = drawn.find((v) => v.index > 0 && v.end > scroller.scrollTop);
    topRow.current = top && { key: top.key, start: top.start, offset: top.start - scroller.scrollTop };
  });
  // Each pairing and unpairing sits just before the first message after it; any after the last message come at the end.
  const pairMarks = useMemo(() => {
    const events = chat.paired?.events ?? chat.events ?? [];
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
  }, [chat.paired?.events, chat.events, chat.title, messages]);

  // Each match shown is brought into view and flashes, as any message gone to.
  useEffect(() => {
    if (currentMatch) rowActions.showMessage(currentMatch);
  }, [currentMatch, rowActions]);

  // A message whose page was being read is gone to once it's here.
  useEffect(() => {
    const id = pendingPage.current;
    if (id && rowOf.has(id)) {
      pendingPage.current = undefined;
      showMessage(id, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when its page comes
  }, [rowOf]);

  // Near either end of what's loaded, the next page is read, as the Android app's pager reads PAGE ahead. Only once
  // you've scrolled: the chat opening at its newest draws its top for a moment, which isn't asking for more.
  const firstDrawn = drawn[0]?.index ?? 0;
  const lastDrawn = drawn[drawn.length - 1]?.index ?? 0;
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!pages || !scroller || dayAt.current.userAt < openedAt.current) return;
    // Where the chat is now, after a page just read above has kept your place, not where it was drawn from.
    const rows = list.measurementsCache;
    const top = rows[Math.min(PAGE_AHEAD_ROWS, rows.length - 1)];
    const bottom = rows[Math.max(0, rows.length - 1 - PAGE_AHEAD_ROWS)];
    if (pages.older && top && scroller.scrollTop < top.end) pages.onOlder();
    if (pages.newer && bottom && scroller.scrollTop + scroller.clientHeight > bottom.start) pages.onNewer();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the drawn rows move
  }, [firstDrawn, lastDrawn, pages?.older, pages?.newer, items.length]);

  // A message asked for before it was drawn is shown once it is.
  useEffect(() => {
    const jump = pendingJump.current;
    if (jump && document.getElementById(`message-${jump.id}`)) {
      pendingJump.current = undefined;
      showMessage(jump.id, jump.smooth);
    }
  });

  /** One row of the chat: an album, a message (with its caption), or a run deleted together. */
  const rowFor = (item: ChatItem) => {
            const i = item.index;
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
                  // As the row around it (see keys): one sent first but arriving second doesn't draw the album afresh.
                  key={m.albumId ?? m.id}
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
                  nameOf={nameOf}
                  selfId={selfId}
                  pinned={!!pinned && all.includes(pinned.id)}
                  previewUrls={ids.map((id) => urls(id).preview)}
                  thumbUrls={ids.map((id) => urls(id).thumb)}
                  localPreviews={ids.map((id) => localPreviews[id])}
                  receipt={own ? receiptOf(last) : undefined}
                  // Someone else's whose sender (a paired device or a guest) isn't here: what's still to come stays still.
                  senderAway={!own && chat.kind === "private" && (!!chat.paired || !!chat.guest) && !chat.online}
                  actions={rowActions}
                />
              );
            }
            // A run deleted together shows as its last one's deleted line, keyed and placed by its first.
            const m = item.kind === "deleted" ? item.messages[item.messages.length - 1]! : item.message;
            const head = item.kind === "deleted" ? item.messages[0]! : m;
            const caption = item.kind === "message" ? item.caption : undefined;
            const ids = item.kind === "deleted" ? item.messages.map((x) => x.id) : [m.id];
            // A photo's caption is picked, found and pinned with the photo it's drawn under.
            const all = caption ? [m.id, caption.id] : ids;
            const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(head.createdAt).toDateString();
            const own = m.senderId === selfId;
            const { download, preview, sized } = urls(m.id);
            return (
              <MessageRow
                key={ids[0]}
                message={m}
                caption={caption}
                deletedCount={ids.length}
                newDay={newDay}
                marks={all.length > 1 ? marksFor(pairMarks.before, all) : pairMarks.before.get(m.id)}
                startsRun={newDay || prev.senderId !== m.senderId || head.createdAt - prev.createdAt > TIME_GAP_MS}
                recent={i + all.length - 1 >= messages.length - 6}
                own={own}
                groupLike={chat.kind !== "private"}
                selecting={!!selection}
                selected={all.some((id) => selection?.ids.has(id))}
                nameOf={nameOf}
                selfId={selfId}
                pinned={!!pinned && all.includes(pinned.id)}
                downloadUrl={download}
                previewUrl={preview}
                // Not here yet, read from its sender: no bigger than Settings → Chats → Streamed previews.
                thumbUrl={sized(readFromSender(m) ? Math.min(previewCap, bubbleThumbPx(m.attachment?.ratio)) : bubbleThumbPx(m.attachment?.ratio))}
                localPreview={localPreviews[m.id]}
                receipt={own ? receiptOf(m) : undefined}
                onSender={!!filesOnSender && !own}
                actions={rowActions}
              />
            );
  };

  /** `smooth: false` jumps straight there: a chat still loading its photos would cut a smooth scroll short. */
  function showMessage(id: string, smooth = true) {
    const el = document.getElementById(`message-${id}`);
    if (!el) {
      // Not drawn: its row is scrolled to, then it's jumped straight to once it's drawn (a long smooth scroll is cut
      // short while the newly drawn messages settle).
      const row = rowOf.get(id);
      if (row === undefined) {
        if (!pages || (!pages.older && !pages.newer)) return false;
        // Not loaded: its page is read, with it in the middle, and it's gone to then.
        pendingPage.current = id;
        void pages.onAround(id).then((found) => {
          if (!found && pendingPage.current === id) pendingPage.current = undefined;
        });
        return true;
      }
      pendingJump.current = { id, smooth: false };
      // Going to it, not staying at the newest.
      atBottomRef.current = false;
      list.scrollToIndex(row, { align: "center" });
      return true;
    }
    // Stay on it: photos loading below mustn't pull the chat back down to the newest message.
    atBottomRef.current = false;
    const row = el.closest<HTMLElement>("[data-row]") ?? el;
    const scroller = scrollerRef.current!;
    // As on the phones, it glides into place a third of the way down. From off screen it first lands most of a screen
    // short of there, on the side you're coming from, so the glide is always short, eased, and in the right direction.
    const height = scroller.clientHeight;
    // Worked out afresh each frame: rows drawn and measured on the way move it, and a place worked out once would miss.
    const aim = () => {
      const now = (document.getElementById(`message-${id}`)?.closest<HTMLElement>("[data-row]") ?? row).getBoundingClientRect();
      return scroller.scrollTop + now.top - scroller.getBoundingClientRect().top - height / 3;
    };
    const target = aim();
    const box = row.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    if (smooth && (box.bottom < view.top || box.top > view.bottom)) scroller.scrollTop = target + (target < scroller.scrollTop ? height * 0.6 : -height * 0.6);
    const done = () => {
      // Then it flashes and fades: the accent at 18% across its row, gone over 1.4 s.
      row.animate([{ backgroundColor: "color-mix(in srgb, var(--accent) 18%, transparent)" }, { backgroundColor: "transparent" }], { duration: 1400, easing: "cubic-bezier(0.4, 0, 0.2, 1)" });
    };
    if (!smooth) {
      scroller.scrollTop = target;
      done();
      hold(scroller, aim);
    } else glide(scroller, aim, () => (done(), hold(scroller, aim)));
    return true;
  }

  // Others' edits not yet looked at, oldest first: the pill takes you to each in turn, and the one it took you to
  // flashes and fades.
  const [seenEdits, markEditSeen] = useSeenEdits();
  const unseenEdits = messages.filter((m) => m.editedAt && !m.deleted && m.senderId !== selfId && seenEdits[m.id] !== m.editedAt);
  function nextEdit() {
    const m = unseenEdits[0];
    if (!m?.editedAt) return;
    markEditSeen([[m.id, m.editedAt]]);
    showMessage(m.id);
  }
  // Streams others stopped sharing or shared again, not yet looked at: a pill of its own, the same way, as on the phones.
  const [seenStreams, markStreamSeen] = useSeenEdits(SEEN_STREAMS_KEY);
  const unseenStreams = messages.filter((m) => m.attachment?.streamChangedAt && !m.deleted && m.senderId !== selfId && seenStreams[m.id] !== m.attachment.streamChangedAt);
  function nextStream() {
    const m = unseenStreams[0];
    if (!m?.attachment?.streamChangedAt) return;
    // Its whole bubble is looked at: an album is one.
    markStreamSeen(unseenStreams.flatMap((each) => ((each.albumId ?? each.id) === (m.albumId ?? m.id) && each.attachment?.streamChangedAt ? [[each.id, each.attachment.streamChangedAt] as const] : [])));
    showMessage(m.id);
  }

  // On the message box, newest first, as the phones' SendOffer stacks them: what was just copied, then the notes; a
  // note's tap goes to the next one, its ✕ counts them all looked at.
  const offer = composer.offer && !composer.offer.dismissed ? composer.offer : undefined;
  const stacked = (offer ? 1 : 0) + (unseenEdits.length ? 1 : 0) + (unseenStreams.length ? 1 : 0) > 1;
  const offerCards = [
    ...(offer ? [{ key: `capture:${offer.at}`, at: offer.at, node: <CopyOfferCard offer={offer} stacked={stacked} /> }] : []),
    ...(unseenEdits.length
      ? [
          {
            key: "edits",
            at: Math.max(...unseenEdits.map((m) => m.editedAt ?? 0)),
            node: (
              <StackNoteCard
                stacked={stacked}
                icon={<EditIcon size={20} />}
                title={unseenEdits.length === 1 ? "1 message edited" : `${unseenEdits.length.toLocaleString()} messages edited`}
                onOpen={nextEdit}
                onClose={() => markEditSeen(unseenEdits.flatMap((m) => (m.editedAt ? [[m.id, m.editedAt] as const] : [])))}
              />
            ),
          },
        ]
      : []),
    ...(unseenStreams.length
      ? [
          {
            key: "streams",
            at: 0,
            node: (
              <StackNoteCard
                stacked={stacked}
                icon={<StreamIcon size={20} />}
                title={streamNewsText(unseenStreams)}
                onOpen={nextStream}
                onClose={() => markStreamSeen(unseenStreams.flatMap((m) => (m.attachment?.streamChangedAt ? [[m.id, m.attachment.streamChangedAt] as const] : [])))}
              />
            ),
          },
        ]
      : []),
  ].sort((a, b) => b.at - a.at);

  // A notification or link pointing at a message: shown once it has arrived (the chat may still be loading).
  useEffect(() => {
    if (focusId && showMessage(focusId, false)) onFocused();
  });

  /** Words pasted that are too long to be a message, waiting on the answer to whether they go as a file. */
  const [longPaste, setLongPaste] = useState<string>();
  /** Their ask for this chat's history, opened from its notice to allow or decline. */
  const [answering, setAnswering] = useState(false);
  /** A notice bar shows under the header, its dome hanging below it: the chat's first row keeps clear of the dome. */
  const [domed, setDomed] = useState(false);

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
    <SearchWords.Provider value={search?.query ?? ""}>
    {/* Outside the chat's paste catcher: pasting into its search box only searches. */}
    {clipPicking && clipboard && (
      <ClipboardPicker clips={clipboard.clips} selfId={selfId} nameOf={(id) => nameOf(id, "A device")} pictureUrl={clipboard.pictureUrl} onPick={pickClip} onClose={() => setClipPicking(false)} />
    )}
    {/* Reacting: the bar over the pressed bubble, the full picker from its ➕, and who reacted with what. */}
    {reacting && (
      <ReactionBar
        key={reacting.message.id}
        anchor={reacting.bubble}
        point={reacting.point}
        own={reacting.message.senderId === selfId}
        current={myReaction((byId.get(reacting.message.id) ?? reacting.message).reactions, selfId)}
        onPick={(emoji) => {
          setReacting(undefined);
          react(reacting.message, emoji);
        }}
        onMore={(at) => {
          setReacting(undefined);
          setReactPicking({ message: reacting.message, at, own: reacting.message.senderId === selfId });
        }}
        onClose={() => setReacting(undefined)}
      />
    )}
    {reactPicking && (
      <EmojiPopover
        anchor={reactPicking.at}
        align={reactPicking.own ? "end" : "start"}
        label="Pick a reaction"
        onPick={(emoji) => {
          setReactPicking(undefined);
          const current = myReaction((byId.get(reactPicking.message.id) ?? reactPicking.message).reactions, selfId);
          react(reactPicking.message, emoji === current ? null : emoji);
        }}
        onClose={() => setReactPicking(undefined)}
      />
    )}
    {reactionsOf && !!byId.get(reactionsOf)?.reactions?.length && (
      <ReactionsSheet
        reactions={byId.get(reactionsOf)!.reactions!}
        selfId={selfId}
        nameOf={(id, fallback) => nameOf(id, fallback)}
        onRemove={reactions?.can(byId.get(reactionsOf)!) ? () => react(byId.get(reactionsOf)!, null) : undefined}
        onClose={() => setReactionsOf(undefined)}
      />
    )}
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
          onCancel={selection.onCancel}
        />
      ) : search ? (
      // As the phones' SearchBar: the field, then a round search button until it's searched, then which match of how
      // many and steps to older and newer ones.
      <header className="z-10 flex h-16 shrink-0 items-center bg-panel pl-1 pr-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:pt-0">
        <button onClick={closeSearch} className="flex size-12 shrink-0 items-center justify-center rounded-full text-foreground" aria-label="Close search" title="Close search">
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
              else if (e.shiftKey ? canNewer : canOlder) step(!e.shiftKey);
            }
            if (e.key === "Escape") {
              e.stopPropagation();
              closeSearch();
            }
          }}
          placeholder="Search this chat"
          aria-label="Search this chat"
          className="h-10 min-w-0 flex-1 bg-field px-3 text-[15px] tracking-[0.5px] text-foreground caret-accent outline-none placeholder:text-muted sq-16"
        />
        {!(search.searched.trim() && search.query === search.searched) ? (
          // Round like the send button, and it wakes the same way as you type.
          <button
            onClick={runSearch}
            disabled={!search.query.trim()}
            className="ml-2 flex size-10 shrink-0 items-center justify-center rounded-full bg-accent-fill text-white transition-[opacity,scale] duration-180 ease-(--ease-compose) disabled:scale-[0.92] disabled:opacity-40"
            aria-label="Search"
            title="Search"
          >
            <SearchIcon size={20} />
          </button>
        ) : (
          <>
            <span aria-live="polite" className="m3 shrink-0 pl-2.5 text-[13px] tabular-nums text-muted">
              {search.count === undefined ? "" : search.count ? matchLabel(search.match, search.count) : "No results"}
            </span>
            <button onClick={() => step(true)} disabled={!canOlder} className="flex size-12 shrink-0 items-center justify-center rounded-full text-foreground disabled:text-muted/40" aria-label="Older match" title="Older match">
              <span className="rotate-180">
                <ChevronIcon size={24} />
              </span>
            </button>
            <button onClick={() => step(false)} disabled={!canNewer} className="flex size-12 shrink-0 items-center justify-center rounded-full text-foreground disabled:text-muted/40" aria-label="Newer match" title="Newer match">
              <ChevronIcon size={24} />
            </button>
          </>
        )}
      </header>
      ) : (
      // As the phones' ChatBar: back, who it is and whether they're here, search and the menu, on the panel. The laptop
      // has its chat list beside it, so no back there.
      <header className="z-10 flex h-16 shrink-0 items-center bg-panel px-1 pt-[env(safe-area-inset-top)] box-content md:box-border md:pl-2 md:pt-0">
        {onBack && (
          <button onClick={onBack} className="flex size-12 shrink-0 items-center justify-center rounded-full text-foreground md:hidden" aria-label="Back to chats">
            <BackIcon />
          </button>
        )}
        {/* Like WhatsApp, a group's or the Lounge's name opens its info; any other chat's, what's been shared in it. */}
        <button
          onClick={chat.kind === "group" ? onGroupInfo : chat.kind === "everyone" ? onLoungeInfo : chat.guest ? undefined : onShowFiles}
          className="flex min-w-0 flex-1 items-center px-1 py-1.5 text-left transition-colors sq-14 hover:bg-hover"
          aria-label={chat.kind === "group" ? `${chat.title}: group info` : chat.kind === "everyone" ? `${chat.title}: info` : `${chat.title}: media and files`}
        >
          <ChatAvatar chat={chat} size="header" />
          <span className="ml-3 min-w-0 flex-1">
            <span className="m3 block truncate text-[16px] font-semibold text-foreground">{chat.title}</span>
            <Marquee className={`m3 text-[13px] ${chat.typingStatus ? "text-accent" : "text-muted"}`}>{chat.typingStatus ?? chat.subtitle}</Marquee>
          </span>
        </button>
        {headerAction}
        <button onClick={() => {
            searchAsked.current++;
            setSearch({ chatId: chat.id, query: "", searched: "", match: 0 });
          }} className="flex size-12 shrink-0 items-center justify-center rounded-full text-foreground" aria-label="Search this chat" title="Search">
          <SearchIcon size={24} />
        </button>
        {(!menu || menu.length > 0) && <DropdownMenu
          label="Chat menu"
          buttonClass="!size-12 !text-foreground"
          items={menu ?? (wifi && !wifi.current ? [
            // A past Wi-Fi's Lounge is only to read: what the menu does would act on this Wi-Fi's.
            ...(onBack ? [{ label: "Close chat", onSelect: onBack }] : []),
          ] : [
            ...(chat.kind === "group" ? [{ label: "Group info", onSelect: onGroupInfo }] : []),
            ...(chat.kind === "everyone" ? [{ label: "Lounge info", onSelect: onLoungeInfo }] : []),
            // A guest's chat has no info page yet, as on the phone.
            ...(chat.guest ? [] : [{ label: "Media and files", onSelect: onShowFiles }]),
            ...(onShowTrash ? [{ label: "Deleted for me", onSelect: onShowTrash }] : []),
            ...(chat.paired?.onRestore ? [{ label: "Restore connection", onSelect: chat.paired.onRestore }] : []),
            ...(chat.paired && !chat.paired.unpaired ? [{ label: `Ask ${chat.title} for history`, onSelect: chat.paired.onAskHistory }] : []),
            ...(chat.paired ? [{ label: "Security code", onSelect: chat.paired.onSecurityCode }] : []),
            // Put aside from above the message box and still fresh: brought back.
            ...(composer.offer?.dismissed && !files.length && !editing ? [{ label: "Show copied", onSelect: composer.offer.dismissed.restore }] : []),
            { label: chatPinned ? "Unpin chat" : "Pin chat to top", onSelect: onTogglePinChat },
            ...(onBack ? [{ label: "Close chat", onSelect: onBack }] : []),
            { label: chat.kind === "private" && !chat.guest ? "Delete chat" : "Clear chat", onSelect: onClearChat, danger: true },
            ...(chat.guest?.onRemove ? [{ label: "Remove", onSelect: chat.guest.onRemove, danger: true }] : []),
            ...(chat.kind === "group" && !chat.left ? [{ label: "Leave group", onSelect: onLeaveGroup, danger: true }] : []),
            ...(chat.left ? [{ label: "Delete group", onSelect: chat.left.onDelete, danger: true }] : []),
            ...(chat.paired && !chat.paired.unpaired ? [{ label: "Unpair", onSelect: chat.paired.onUnpair, danger: true }] : []),
          ])}
        />}
      </header>
      )}

      {/* Under the header, one notice at a time, as the phones' ChatBanners: who joined, its code to show, history asked
          for or on its way, the pinned message; in the Lounge the Wi-Fi it shows, folding with them as one block. */}
      <NoticeBanner
        onDomed={setDomed}
        notices={
          selection
            ? []
            : [
                ...(joined ? [{ key: `joined:${joined.id}`, icon: <PeopleIcon size={17} />, title: chat.title, body: `${joined.name} joined`, label: `${joined.name} joined: their profile`, onAction: joined.onOpen }] : []),
                ...(chat.paired?.onShowCode
                  ? [{ key: "scan", icon: <QrIcon size={17} />, title: `Is ${chat.title} on this Wi-Fi?`, body: "Scan this computer’s code with it", label: "Show this computer’s code", onAction: chat.paired.onShowCode }]
                  : []),
                ...(chat.paired?.historyAsk
                  ? [{ key: "asks", icon: <HistoryIcon size={17} />, title: `${chat.title} asks for your history`, body: "Tap to allow or decline", label: "Allow or decline", urgent: true, onAction: () => setAnswering(true) }]
                  : []),
                ...(chat.paired?.restoring
                  ? [
                      {
                        key: "history",
                        icon: <HistoryIcon size={17} />,
                        ...((r) =>
                          r.total === undefined
                            ? { title: `Asked ${chat.title} for your history`, body: "Nothing comes until they allow it", label: `Asked ${chat.title} for your history` }
                            : {
                                title: `Getting history from ${chat.title}`,
                                body: `${r.got.toLocaleString()} of ${r.total.toLocaleString()} messages so far`,
                                label: "Getting history",
                                progress: r.total ? r.got / r.total : 1,
                              })(chat.paired.restoring),
                        onAction: () => undefined,
                        // Its ✕ stops waiting, as the pinned one's unpins.
                        onClose: chat.paired.onStopHistory,
                        closeLabel: "Stop waiting",
                      },
                    ]
                  : []),
                ...(pinned ? [{ key: "pin", icon: <PinIcon size={17} />, title: `Pinned · ${pinned.sender}`, body: pinned.preview, label: "Go to the pinned message", onAction: () => showMessage(pinned.id), onClose: pinned.onUnpin, closeLabel: "Unpin message" }] : []),
              ]
        }
        below={
          wifi && !selection ? (
        // As the phones': one pill under the header saying whose messages show; the Wi-Fis to pick from are in a sheet.
        <div className="flex bg-panel px-4 pb-2 pt-0.5">
          <button
            onClick={wifi.onOpen}
            aria-label={`Messages from ${wifi.name}${wifi.current && !wifi.all ? ", this Wi-Fi" : ""}. Show another Wi-Fi’s`}
            className="flex min-w-0 max-w-full items-center rounded-full bg-field py-[7px] pl-3 pr-2.5 transition-colors hover:bg-hover"
          >
            <span className="shrink-0 text-accent">
              <WifiIcon size={16} />
            </span>
            <span className="m3 ml-2 max-w-60 truncate text-[13.5px] font-medium text-foreground">
              {wifi.name}
              {wifi.current && !wifi.all && " · this Wi-Fi"}
            </span>
            <span className="ml-1 shrink-0 text-muted">
              <ChevronIcon size={16} />
            </span>
          </button>
        </div>
          ) : undefined
        }
      />
      {answering && chat.paired?.historyAsk && (
        <HistoryAnswer name={chat.title} total={chat.paired.historyAsk.total} bytes={chat.paired.historyAsk.bytes} onAnswer={chat.paired.historyAsk.onAnswer} onClose={() => setAnswering(false)} />
      )}

      <div className="wallpaper flex min-h-0 flex-1 flex-col">
        {/* 4 above the first row, and the dome's 24 more while a notice bar hangs one there (as the phones' DOME_ROOM). */}
        <main ref={scrollerRef} style={{ paddingBottom: 8 + footerH }} className={`flex-1 overflow-y-auto px-2.5 ${domed ? "pt-7" : "pt-1"}`} aria-live="polite">
          <div ref={contentRef} className="mx-auto flex max-w-4xl flex-col">
            <div aria-hidden style={{ height: drawn[0]?.start ?? 0 }} />
            {drawn.map((v) => (
              // Its own box, so a row's margins are measured with it.
              <div key={v.key} data-index={v.index} ref={list.measureElement} className="flow-root">
                {v.index === 0 && pages?.older ? (
                  // Earlier messages still to read above: the card comes with the chat's very first.
                  <div className="h-2" />
                ) : v.index === 0 ? (
            // As the phones' scope cards: who can read it, on a squircle card 16 in from the sides, its icon on the
            // accent's soft chip.
            <div className="page-in mx-1.5 mb-3 mt-2 flex flex-col bg-panel/94 p-3.5 sq-22">
              <div className="flex items-center">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-chip-on text-chip-on-ink">
                {chat.scope ? chat.scope.icon : chat.kind === "everyone" ? <PeopleIcon size={20} /> : <LockIcon size={20} />}
              </span>
              <div className="ml-3 min-w-0 flex-1 text-left">
                <p className="m3 text-[15px] font-semibold text-foreground">
                  {chat.scope ? chat.scope.title : chat.kind === "everyone"
                    ? "Everyone on this Wi-Fi"
                    : chat.kind === "group"
                      ? "Just the devices in this group"
                      : chat.kind === "mine"
                        ? "Just you"
                        : "Just the two of you"}
                </p>
                <p className="text-[13px] leading-[18px] tracking-[0.5px] text-muted">
                  {chat.scope ? chat.scope.body : chat.kind === "everyone"
                    ? "Messages here go to everyone on this Wi-Fi who opens AirVite. Nothing goes to the internet."
                    : chat.kind === "group" && isPhoneGroupChat(chat.id)
                      ? "A group of paired devices. Messages and files are sealed between each two members, so only they can read them. Only members your laptop is paired with get what you send here. Nothing goes to the internet."
                    : chat.kind === "group"
                      ? "Only the devices in this group see its messages and files. They stay on this Wi-Fi."
                      : chat.kind === "mine"
                        ? "Notes, links and files for yourself. They stay on this computer: nothing here is sent anywhere."
                      : chat.paired
                        ? `Messages and files here are sealed so only your laptop and ${chat.title} can read them. Nothing goes to the internet.`
                        : `Messages here are only between you and ${chat.title}, and stay on this Wi-Fi.`}
                </p>
              </div>
              </div>
              {chat.paired && !chat.paired.unpaired && !chat.paired.restoring && messages.length === 0 && (
                <button onClick={chat.paired.onAskHistory} className="pill mt-3 flex w-full items-center justify-center bg-chip-on py-2.5 text-chip-on-ink transition-[filter] hover:brightness-95">
                  <HistoryIcon size={16} />
                  <span className="m3 ml-2 text-[13px] font-semibold">Ask for your earlier messages</span>
                </button>
              )}
            </div>
                ) : (
                  rowFor(items[v.index - 1]!)
                )}
              </div>
            ))}
            <div aria-hidden style={{ height: list.getTotalSize() - (drawn[drawn.length - 1]?.end ?? 0) }} />
            {pairMarks.after.length > 0 && (
              <div className="mt-4">
                <PairMarks key={pairMarks.after[pairMarks.after.length - 1]!.key} marks={pairMarks.after} />
              </div>
            )}
            {/* Nothing said yet: under the notes when there are some, else in the middle (below), as on the phones. */}
            {canWave && pairMarks.after.length > 0 && <SayHi chat={chat} onWave={composer.wave} className="py-6" />}
            <div ref={bottomRef} />
          </div>
        </main>
        {canWave && !pairMarks.after.length && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center py-6">
            <SayHi chat={chat} onWave={composer.wave} />
          </div>
        )}
        {/* While scrolling, the day of the topmost message floats at the top, then fades once you stop, as on the phones. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center"
          style={{ opacity: floating.shown ? 1 : 0, transition: `opacity ${floating.shown ? 150 : 300}ms var(--ease-compose)` }}
        >
          {floating.at !== undefined && <DayChip at={floating.at} top={8} />}
        </div>
        {/* Bottom right, over the messages, as on the phones: the playing audio once it's out of sight, then the way back
            to the newest, with how many came from them since. They sit just over the message box, under the paste pill. */}
        <div className="pointer-events-none absolute right-3 z-20 flex flex-col items-end" style={{ bottom: 4 + Math.max(0, footerH - pasteH) }}>
          <Reveal show={!!nowPlaying && !nowPlaying.inView} kind="pop" from={0.9} className="pb-2.5">
            {nowPlaying && <MiniPlayer playing={nowPlaying} />}
          </Reveal>
          <Reveal show={!atBottom} kind="pop">
            <ToNewest count={newBelow} onClick={toNewest} />
          </Reveal>
        </div>
        {/* Floating over the messages, as on the phones: they scroll on behind it, under a soft fade so what passes behind
            reads as behind, and it measures itself so the newest one still clears it. Only what's on it takes clicks. */}
        <div ref={footerRef} className="composer-fade pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col">
          {/* Who's typing: what they're writing as it forms (Live typing), or three dots rising in turn. */}
          {liveDrafts.map((t) =>
            t.draft || t.attachments ? (
              <div key={t.id} className="message-in ml-[50px] mr-12 mb-1.5 max-w-[calc(100%-50px-3rem)] self-start bg-bubble-in px-3 py-2 [border-radius:calc(6px*var(--sq))_calc(20px*var(--sq))_calc(20px*var(--sq))_calc(20px*var(--sq))]">
                {t.draft && (
                  // Two lines at most, the newest: what's being typed now stays in sight, and earlier lines go up out of it.
                  <p className="flex max-h-[calc(2*var(--chat-leading))] flex-col justify-end overflow-hidden whitespace-pre-wrap [overflow-wrap:anywhere] text-(length:--chat-text) leading-(--chat-leading) tracking-normal text-muted">
                    <span>
                      <LetterByLetter text={t.draft} />
                    </span>
                  </p>
                )}
                {/* What they've picked to send with it, as the header says it. */}
                {t.attachments && <p className="text-[13px] font-semibold leading-5 text-accent">{t.attachments}</p>}
              </div>
            ) : (
              <TypingBubble key={t.id} />
            ),
          )}
          {chat.typing && !liveDrafts.length && <TypingBubble />}
          {wifi && !wifi.current ? (
            <ClosedFooter title="Only to read">
              {wifi.loading && <Spinner size={12} />} These messages are from {wifi.name}. You’re not on that Wi-Fi, so you can only read them.
            </ClosedFooter>
          ) : chat.left ? (
            <ClosedFooter title={chat.left.by ? `${chat.left.by} removed you` : "You left this group"} action={{ label: "Delete chat", danger: true, onClick: chat.left.onDelete }}>
              You can’t send or get messages here. What was said stays until you delete it.
            </ClosedFooter>
          ) : chat.guest?.removed ? (
            <ClosedFooter title={`${chat.title} was removed`} />
          ) : chat.paired?.unpaired ? (
            // Pairing needs the other laptop here to answer: on another Wi-Fi, or away, there's no one to ask.
            <ClosedFooter title="No longer paired" unpaired action={{ label: "Connect again", disabled: !chat.paired.here, onClick: chat.paired.onPairAgain }}>
              Your messages with {chat.title} stay here. Pair again to keep talking.
            </ClosedFooter>
          ) : (
            <>
              {/* Typing in the box: a small pill to paste it in instead, dragged down to leave it be. Out of the way while
                  the @ list is up, which floats where it was. */}
              <Reveal show={!!composer.offer && !composer.offer.dismissed && focused && !mentionChoices.length} kind="expand" onHeight={setPasteH}>
                {composer.offer && <PastePill kind={composer.offer.kind} onPaste={composer.offer.paste} onSkip={composer.offer.skip} />}
              </Reveal>
              {/* Floats over the messages just above the box, taking no room of its own. */}
              <div className="relative h-0">
                <MentionSuggestions matches={mentionChoices} onPick={pickMention} />
              </div>
              <div className="pointer-events-auto relative px-3 pt-1 pb-[max(12px,env(safe-area-inset-bottom))]">
                {/* Not typing in the box, as the phones' SendOffer: what was just copied, stacked with the notes (messages
                    edited, streams stopped), newest first, sitting on the box as one with it. Not while editing or picking. */}
                <Appear show={offerCards.length > 0 && !focused && !files.length && !editing} className="pointer-events-none absolute inset-0">
                  {offerCards.length > 0 && (
                    <Foldable edge="bottom" show="Show offer" foldKey={offerCards[0]!.key} attention={offerCards.some((c) => !c.key.startsWith("capture"))}>
                      <div className="pb-1 pt-2">
                        <Stack height={52} track="many" cards={offerCards} />
                      </div>
                    </Foldable>
                  )}
                </Appear>
                {/* One card holds it all, as on the phones: what you're replying to, what you picked, then +, the words and
                    send. The whole of it grows and shrinks smoothly as they come and go. */}
                <SmoothHeight data-composer className="relative z-[1] bg-panel sq-28 dark:bg-field">
                  {editing && <ReplyCard key={editing.id} reply={editing} title="Editing message" own editing cancelLabel="Cancel edit" thumbnail={quoteThumb(editing)} onTap={() => showMessage(editing.id)} onCancel={composer.cancelEdit} />}
                  {replyTo && !editing && (
                    <ReplyCard
                      key={replyTo.id}
                      reply={replyTo}
                      title={replyTo.senderId === selfId ? "Replying to yourself" : `Replying to ${nameOf(replyTo.senderId, replyTo.senderName)}`}
                      own={replyTo.senderId === selfId}
                      thumbnail={quoteThumb(replyTo)}
                      onTap={() => showMessage(replyTo.id)}
                      onCancel={composer.cancelReply}
                    />
                  )}
                  {files.length > 0 && (
                    <PickedTray files={files} streams={composer.streams} mustStream={composer.mustStream} canStream={composer.canStream} setStreams={composer.setStreams} removeFile={composer.removeFile} way={composer.way} onAdd={composer.chooseFiles} />
                  )}
                  <div className="flex items-end p-1.5">
                    <AttachMenu onFiles={composer.chooseFiles} onClipboard={clipboard && hasClipboard(clipboard.clips, selfId) ? () => setClipPicking(true) : undefined} />
                    <div className="relative flex min-h-11 min-w-0 flex-1 items-center pl-1">
                      {tinted && (
                        // Same box as the textarea (padding, font, wrapping, scroll), so each letter sits under its own.
                        <div
                          ref={tintRef}
                          aria-hidden
                          className="pointer-events-none absolute inset-y-0 left-1 right-0 overflow-y-auto whitespace-pre-wrap break-words py-[11px] text-(length:--chat-text) leading-(--chat-leading) tracking-normal [scrollbar-color:transparent_transparent]"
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
                        onFocus={() => setFocused(true)}
                        onBlur={() => setFocused(false)}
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
                            send();
                          }
                        }}
                        rows={1}
                        placeholder={files.length ? "Add a caption" : "Type a message"}
                        aria-label="Message"
                        // Six lines, then it scrolls, as on the phones.
                        className={`relative max-h-[calc(6*var(--chat-leading)+22px)] min-w-0 max-w-full flex-1 resize-none bg-transparent py-[11px] text-(length:--chat-text) leading-(--chat-leading) tracking-normal caret-accent outline-none placeholder:text-muted select-text [-webkit-user-select:text] [field-sizing:content] ${tinted ? "text-transparent" : ""}`}
                      />
                    </div>
                    <ComposerEmojiButton onPick={insertEmoji} closeOn={sends} />
                    {/* It wakes as you type: brightening and growing a touch, instead of switching on. */}
                    <button
                      onClick={send}
                      disabled={!text.trim() && !files.length}
                      aria-label={editing ? "Save edit" : "Send"}
                      className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent-fill text-white transition-[opacity,scale] duration-180 ease-(--ease-compose) disabled:scale-[0.92] disabled:opacity-40"
                    >
                      <span className="translate-x-px">
                        <SendIcon size={20} />
                      </span>
                    </button>
                  </div>
                </SmoothHeight>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
    </SearchWords.Provider>
    </Mentions.Provider>
  );
}

/** How a quote in a bubble shows what it quotes. */
type QuotedLook = { icon?: ReactNode; thumb?: ReactNode; self: boolean };

/** Something a chat wants you to see under its header, as the phones' Notice: `urgent` has to be answered, so while folded
 * its dome keeps stirring until it's opened. */
type NoticeItem = { key: string; icon: ReactNode; title: string; body: string; label: string; progress?: number; urgent?: boolean; onClose?: () => void; closeLabel?: string; onAction: () => void };

/**
 * The bar under a chat's header, as the phones' NoticeBanner: one notice at a time, scrolled up or down for the next, a
 * slim track at the left showing which of how many. It folds away to a dome under the header (a chat opens with only
 * the dome) and folds itself after 10 s; something new stirs the dome rather than bringing it out. `below` (the Lounge's
 * Wi-Fi pill) folds with the notices as one block.
 */
function NoticeBanner({ notices, below, onDomed }: { notices: NoticeItem[]; below?: ReactNode; onDomed: (domed: boolean) => void }) {
  // Counts the times something new came: only that stirs it, not one going away.
  const keys = notices.map((n) => n.key).concat(below ? ["below"] : []);
  const shown = keys.length > 0;
  useEffect(() => onDomed(shown), [shown, onDomed]);
  const [seen, setSeen] = useState({ keys: new Set<string>(), arrivals: 0 });
  if (keys.some((k) => !seen.keys.has(k))) setSeen({ keys: new Set(keys), arrivals: seen.arrivals + 1 });
  else if (keys.length !== seen.keys.size) setSeen({ keys: new Set(keys), arrivals: seen.arrivals });
  return (
    <Appear show={keys.length > 0} className="relative z-10 shrink-0">
      <Foldable edge="top" show="Show notice" foldKey={seen.arrivals} attention={notices.some((n) => n.urgent)}>
        {(notices.length > 0 || !below) && (
          <div className="bg-panel">
            <Stack height={60} track="always" cards={notices.map((n) => ({ key: n.key, node: <NoticeLine notice={n} /> }))} />
          </div>
        )}
        {below}
      </Foldable>
    </Appear>
  );
}

/** One notice: its icon on the accent's soft chip, a small title over one line of what it's about, ✕ when it can go. */
function NoticeLine({ notice: n }: { notice: NoticeItem }) {
  return (
    <div className="relative flex h-full items-center">
      <button onClick={n.onAction} aria-label={n.label} className={`flex h-full min-w-0 flex-1 items-center pl-2.5 text-left ${n.onClose ? "" : "pr-4"}`}>
        <span className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-chip-on text-chip-on-ink">{n.icon}</span>
        <span className="m3 ml-3 min-w-0 flex-1">
          <span className="block truncate text-[12px] font-medium text-chip-on-ink">{n.title}</span>
          <span className="block truncate text-[14px] text-foreground">{n.body}</span>
        </span>
      </button>
      {n.onClose && (
        <button onClick={n.onClose} aria-label={n.closeLabel ?? "Dismiss"} title={n.closeLabel ?? "Dismiss"} className="mr-1 flex size-12 shrink-0 items-center justify-center rounded-full text-muted">
          <CloseIcon />
        </button>
      )}
      {n.progress !== undefined && (
        <span aria-hidden className="absolute bottom-0 left-0 h-0.5 bg-accent-fill transition-[width] duration-[178ms] ease-(--spring-1-1500)" style={{ width: `${Math.min(1, Math.max(0, n.progress)) * 100}%` }} />
      )}
    </div>
  );
}

/** A note stacked with what was copied on the message box, as the phones' StackNote: a tap goes to it, ✕ lets it go. */
function StackNoteCard({ stacked, icon, title, onOpen, onClose }: { stacked: boolean; icon: ReactNode; title: string; onOpen: () => void; onClose: () => void }) {
  return (
    <div className={`flex h-full select-none items-center ${stacked ? "pl-3" : "pl-2"}`}>
      <button onClick={onOpen} aria-label={`${title}: go to it`} className="flex min-w-0 flex-1 items-center text-left sq-14 transition-colors hover:bg-hover">
        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center bg-bar text-chip-on-ink sq-12">
          {icon}
        </span>
        <span className="m3 ml-3 min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold text-foreground">{title}</span>
          <span className="block truncate text-[12px] text-muted">Tap to go to it</span>
        </span>
      </button>
      <button onClick={onClose} aria-label="Dismiss" title="Dismiss" className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover">
        <CloseIcon size={18} />
      </button>
    </div>
  );
}

/** A paired device asks for this chat's history, opened from its notice: allow or decline, as the phones' HistoryAnswer. */
function HistoryAnswer({ name, total, bytes, onAnswer, onClose }: { name: string; total: number; bytes: number; onAnswer: (allowed: boolean) => void; onClose: () => void }) {
  const answer = (allowed: boolean) => {
    onClose();
    onAnswer(allowed);
  };
  return (
    <Sheet label={`${name} asks for your history`} onClose={onClose}>
      <h2 className="pl-6 pr-3 pt-2 text-[20px] font-medium">{name} asks for your history</h2>
      <p className="px-6 pt-1.5 text-[14px] text-muted">
        {total === 1 ? "1 message" : `${total.toLocaleString()} messages`}
        {bytes > 0 && " · with files"} · only this chat
      </p>
      <div className="h-2" />
      <button onClick={() => answer(true)} className={SHEET_ITEM}>
        <span className="flex size-6 shrink-0 items-center justify-center text-muted">
          <TickIcon />
        </span>
        Allow
      </button>
      <button onClick={() => answer(false)} className={`${SHEET_ITEM} text-danger`}>
        <span className="flex size-6 shrink-0 items-center justify-center">
          <CloseIcon />
        </span>
        Decline
      </button>
    </Sheet>
  );
}

/** A quoted photo's or video's small picture: its address, and whether it's a video (and so read for its first frame). */
type QuoteThumbData = { src: string; video?: boolean; frame?: boolean };

/** As the phones' QuoteThumb: 44 square with 8 corners, a video with its small play mark. */
export function QuoteThumb({ thumb, className = "" }: { thumb: QuoteThumbData; className?: string }) {
  return (
    <span className={`relative block size-11 shrink-0 overflow-hidden sq-8 ${className}`}>
      {thumb.frame ? (
        <VideoStill src={thumb.src} className="pointer-events-none size-full object-cover" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- served by the LAN host
        <img src={thumb.src} alt="" draggable={false} className="size-full object-cover" />
      )}
      {thumb.video && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex size-5 items-center justify-center rounded-full bg-black/45 text-white">
            <PlayIcon size={11} />
          </span>
        </span>
      )}
    </span>
  );
}

/** What a quoted message carries, as a mark, as the phones' quotedIcon: none for words alone. */
export function quotedIcon(a: Message["attachment"], size: number): ReactNode {
  if (!a) return null;
  const kind = previewKind(a);
  const ext = a.name.slice(a.name.lastIndexOf(".") + 1).toLowerCase();
  if (kind === "image" || ["jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "bmp"].includes(ext)) return <ImageIcon size={size} />;
  if (kind === "video" || a.mimeType.startsWith("video/")) return <VideoIcon size={size} />;
  if (a.name.startsWith("Voice message")) return <MicIcon size={size} />;
  if (kind === "audio" || a.mimeType.startsWith("audio/")) return <MusicIcon size={size} />;
  if (a.mimeType === "inode/directory") return <FolderIcon size={size} />;
  return <FileIcon size={size} />;
}

/**
 * Over the words, what you're answering (or editing), as the phones' ReplyBar: tinted with its sender's colour (yours
 * in the accent), a bar down the left, "Replying to …" with the reply mark, then one line of what it says with its
 * kind's icon, its picture for a photo or video, and the cross. A click goes to it in the chat. Others' names are mixed
 * toward black (or white in dark mode) so every sender colour reads at 4.5:1, which the phones' raw colours don't.
 */
function ReplyCard({ reply, title, own = false, editing = false, thumbnail, onTap, onCancel, cancelLabel = "Cancel reply" }: { reply: Message; title: string; own?: boolean; editing?: boolean; thumbnail?: QuoteThumbData; onTap: () => void; onCancel: () => void; cancelLabel?: string }) {
  const colour = own || editing ? "var(--chip-on-ink)" : colourFor(reply.senderId ?? reply.senderName);
  const a = reply.attachment;
  const text = reply.text || (a ? quotedName(a) : "");
  return (
    <div className="px-1.5 pt-1.5">
      <div
        className="flex items-center overflow-hidden py-2 pl-3 pr-0.5 sq-22"
        style={{ background: `color-mix(in srgb, ${colour} 10%, transparent)`, ["--who" as string]: colour }}
      >
        <button onClick={onTap} className="flex min-w-0 flex-1 items-stretch text-left">
          <span aria-hidden className="pill w-[3px] shrink-0" style={{ background: colour }} />
          <span className="ml-2.5 min-w-0 flex-1 self-center">
            <span
              className={`m3 flex items-center text-[13px] font-semibold ${
                own || editing ? "text-chip-on-ink" : "text-[color-mix(in_srgb,var(--who)_62%,black)] dark:text-[color-mix(in_srgb,var(--who)_55%,white)]"
              }`}
            >
              <span className="shrink-0">{editing ? <EditIcon size={14} /> : <ReplyIcon size={14} />}</span>
              <span className="ml-[5px] truncate">{title}</span>
            </span>
            <span className="m3 mt-0.5 flex items-center text-[14px]">
              {a && <span className="mr-1 shrink-0 text-muted">{quotedIcon(a, 15)}</span>}
              <span className="truncate text-foreground/80">{text}</span>
            </span>
          </span>
          {thumbnail && <QuoteThumb thumb={thumbnail} className="ml-2 self-center" />}
        </button>
        <button className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:text-foreground" aria-label={cancelLabel} title={cancelLabel} onClick={onCancel}>
          <CloseIcon size={18} />
        </button>
      </div>
    </div>
  );
}

/** A quoted attachment with no words, named as the phones' previewOf names it. */
function quotedName(a: NonNullable<Message["attachment"]>): string {
  const kind = previewKind(a);
  if (a.mimeType === "image/gif") return "GIF";
  if (kind === "image") return "Photo";
  if (kind === "video") return "Video";
  if (a.name.startsWith("Voice message")) return "Voice message";
  return a.name;
}

/** The + beside the message box: it opens the Attach sheet (attach-sheet.tsx), as the phones' + does. */
function AttachMenu({ onFiles, onClipboard }: { onFiles: (files: File[]) => void; onClipboard?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label="Attach"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`Attach files of any size (over ${formatBytes(MAX_ATTACHMENT_BYTES)} they are shared live from this device)`}
        className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:text-foreground"
      >
        <PlusIcon />
      </button>
      <AttachSheet open={open} onClose={() => setOpen(false)} onFiles={onFiles} onClipboard={onClipboard} />
    </>
  );
}

/** Scrolls to `to` over 560ms on Compose's FastOutSlowIn curve, as the phones' animateScrollBy(tween(560)), then `done`. */
/** Where `aim` says, kept inside what the scroller can reach. */
const clampTo = (scroller: HTMLElement, aim: () => number) => Math.max(0, Math.min(aim(), scroller.scrollHeight - scroller.clientHeight));

/** Scrolls to where `aim` says, eased over 560 ms; aimed again each frame, as rows drawn on the way can move it. */
function glide(scroller: HTMLElement, aim: () => number, done: () => void) {
  const from = scroller.scrollTop;
  if (Math.abs(clampTo(scroller, aim) - from) < 1 || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    scroller.scrollTop = clampTo(scroller, aim);
    return done();
  }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / 560);
    scroller.scrollTop = from + (clampTo(scroller, aim) - from) * fastOutSlowIn(t);
    if (t < 1) requestAnimationFrame(step);
    else done();
  };
  requestAnimationFrame(step);
}

/**
 * Keeps a message just gone to where `aim` says for a moment after, while the rows around it finish drawing (photos
 * loading, rows measured), so it doesn't come into view and slip out again. Scrolling, a touch or a key lets go at once.
 */
function hold(scroller: HTMLElement, aim: () => number, ms = 700) {
  const until = performance.now() + ms;
  let held = true;
  const letGo = () => (held = false);
  const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  events.forEach((e) => scroller.addEventListener(e, letGo, { passive: true, once: true }));
  const step = (now: number) => {
    if (!held || now > until) return events.forEach((e) => scroller.removeEventListener(e, letGo));
    const to = clampTo(scroller, aim);
    if (Math.abs(to - scroller.scrollTop) > 1) scroller.scrollTop = to;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** cubic-bezier(0.4, 0, 0.2, 1) at time t: solves for the curve's x by Newton's method, then reads its y. */
export function fastOutSlowIn(t: number) {
  const bez = (a: number, b: number, u: number) => 3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
  let u = t;
  for (let i = 0; i < 8; i++) {
    const dx = 3 * 0.4 * (1 - u) ** 2 + 6 * (0.2 - 0.4) * u * (1 - u) + 3 * (1 - 0.2) * u * u;
    if (Math.abs(dx) < 1e-6) break;
    u -= (bez(0.4, 0.2, u) - t) / dx;
    u = Math.max(0, Math.min(1, u));
  }
  return bez(0, 1, u);
}

/** Shows and hides what's in it as the phones' AnimatedVisibility does, kept on screen while it goes. */
export function Reveal({
  show,
  kind,
  className = "",
  style,
  onHeight,
  from = 0.8,
  children,
}: {
  show: boolean;
  /** "expand": fades in (160ms) as it grows from nothing (200ms), and out (120ms) as it shrinks (160ms). "pop": fades and grows from 0.8 (200ms), and back (160ms). */
  kind: "expand" | "pop";
  className?: string;
  style?: React.CSSProperties;
  /** Its height as it changes, 0 once gone. Kept the same function. */
  onHeight?: (height: number) => void;
  /** "pop": the scale it grows from and shrinks to. */
  from?: number;
  children: ReactNode;
}) {
  const [phase, setPhase] = useState<"entering" | "open" | "leaving" | "gone">(show ? "open" : "gone");
  if (show && (phase === "gone" || phase === "leaving")) setPhase("entering");
  if (!show && (phase === "open" || phase === "entering")) setPhase("leaving");
  // What it showed, kept while it goes, so it doesn't empty first.
  const [kept, setKept] = useState(children);
  if (show && children !== kept) setKept(children);
  useEffect(() => {
    if (phase === "entering") {
      let inner = 0;
      const outer = requestAnimationFrame(() => (inner = requestAnimationFrame(() => setPhase("open"))));
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    if (phase === "leaving") {
      const timer = setTimeout(() => setPhase("gone"), 160);
      return () => clearTimeout(timer);
    }
  }, [phase]);
  const mounted = phase !== "gone";
  const open = phase === "open";
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !onHeight) return;
    const observer = new ResizeObserver(() => onHeight(el.offsetHeight));
    observer.observe(el);
    return () => {
      observer.disconnect();
      onHeight(0);
    };
  }, [mounted, onHeight]);
  if (!mounted) return null;
  if (kind === "pop")
    return (
      <div
        ref={ref}
        className={`ease-(--ease-compose) ${className}`}
        style={{ ...style, opacity: open ? 1 : 0, scale: open ? "1" : String(from), transition: `opacity ${open ? 200 : 160}ms, scale ${open ? 200 : 160}ms` }}
      >
        {kept}
      </div>
    );
  return (
    <div
      ref={ref}
      className={`grid ease-(--ease-compose) ${className}`}
      style={{ ...style, gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0, transition: open ? "grid-template-rows 200ms, opacity 160ms" : "grid-template-rows 160ms, opacity 120ms" }}
    >
      <div className="flex min-h-0 flex-col justify-end overflow-hidden">{kept}</div>
    </div>
  );
}

/** Grows and shrinks to what's in it over 220ms, as the phones' animateContentSize: the message box's card. */
function SmoothHeight({ className = "", children, ...rest }: { className?: string; children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const el = inner.current!;
    const observer = new ResizeObserver(() => setHeight(el.offsetHeight));
    observer.observe(el);
    setHeight(el.offsetHeight);
    return () => observer.disconnect();
  }, []);
  return (
    <div {...rest} className={`overflow-hidden transition-[height] duration-220 ease-(--ease-compose) ${className}`} style={{ height }}>
      <div ref={inner}>{children}</div>
    </div>
  );
}

/**
 * Something just copied, while typing: a small pill over the message box, as on the phones. A click pastes it in;
 * dragged down past 32px it's left be, and it fades the further it goes.
 */
function PastePill({ kind, onPaste, onSkip }: { kind: CopyOffer["kind"]; onPaste: () => void; onSkip: () => void }) {
  const [drag, setDrag] = useState(0);
  const [held, setHeld] = useState(false);
  const from = useRef<{ y: number; moved: boolean }>(undefined);
  return (
    <div className="flex justify-center pt-1.5">
      <button
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          from.current = { y: e.clientY, moved: false };
          setHeld(true);
        }}
        onPointerMove={(e) => {
          if (!from.current) return;
          const dy = Math.max(0, e.clientY - from.current.y);
          if (dy > 4) from.current.moved = true;
          setDrag(dy);
        }}
        onPointerUp={() => {
          const moved = from.current?.moved;
          from.current = undefined;
          setHeld(false);
          if (drag > 32) return onSkip();
          setDrag(0);
          if (!moved) onPaste();
        }}
        onPointerCancel={() => {
          from.current = undefined;
          setHeld(false);
          setDrag(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onPaste();
          }
        }}
        // Keeps the cursor in the message box.
        onMouseDown={(e) => e.preventDefault()}
        style={{
          transform: `translateY(${drag}px)`,
          opacity: 1 - Math.min(0.8, drag / 64),
          transition: held ? "none" : "transform 178ms var(--spring-1-1500), opacity 178ms var(--spring-1-1500)",
        }}
        className="pill pointer-events-auto flex touch-none items-center bg-panel py-[9px] pl-3 pr-4 dark:bg-field"
      >
        <span className="text-chip-on-ink">{kind === "image" ? <ImageIcon size={18} /> : <ClipboardIcon size={18} />}</span>
        <span className="m3 ml-2 text-[13.5px] font-semibold text-foreground">{kind === "image" ? "Tap to paste image" : "Tap to paste text"}</span>
      </button>
    </div>
  );
}

/** Three dots rising and falling in turn in a small bubble from them, as the phones show someone typing. */
function TypingBubble() {
  return (
    <span
      aria-label="Typing"
      className="message-in mb-1.5 ml-[50px] flex self-start bg-bubble-in px-4 py-3.5 [border-radius:calc(6px*var(--sq))_calc(20px*var(--sq))_calc(20px*var(--sq))_calc(20px*var(--sq))]"
    >
      {[0, 1, 2].map((i) => (
        <span key={i} className={`typing-lift-${i} mx-[2.5px] block size-[7px] rounded-full bg-accent`} />
      ))}
    </span>
  );
}

/** Nothing said yet, as on the phones: a wave, "No messages yet", and a button that says hi (not to yourself). */
function SayHi({ chat, onWave, className = "" }: { chat: OpenChat; onWave: () => void; className?: string }) {
  const mine = chat.kind === "mine";
  return (
    <div className={`m3 flex flex-col items-center ${className}`}>
      <span className="text-[48px]">👋</span>
      <span className="mt-3 text-[16px] font-semibold text-foreground">No messages yet</span>
      <span className="mt-1 line-clamp-2 px-10 text-center text-[14px] text-muted">
        {chat.kind === "everyone" ? "Say hi to everyone on this Wi-Fi" : mine ? "Keep notes, links and files for yourself. They stay on this computer." : `Say hi to ${chat.title}`}
      </span>
      {!mine && (
        <button onClick={onWave} className="pill pointer-events-auto mt-4 bg-chip-on px-5 py-2.5 text-[14px] font-semibold text-chip-on-ink">
          Say hi 👋
        </button>
      )}
    </div>
  );
}

/** Back to the newest message, as on the phones: a round button, with how many came from them while you were up; or, up, back to the top. */
/** `solid`: on the accent, for a list of rows the panel-coloured one would disappear into. */
export function ToNewest({ count, up, solid, onClick }: { count: number; up?: boolean; solid?: boolean; onClick: () => void }) {
  const label = up ? "Back to the top" : "Newest messages";
  return (
    <span className="pointer-events-auto relative block">
      <button onClick={onClick} aria-label={label} title={label} className={`mr-0.5 mt-1.5 flex size-[42px] items-center justify-center rounded-full ${solid ? "bg-accent-fill text-white" : "bg-panel text-foreground"}`}>
        <span className={up ? "rotate-180" : undefined}>
          <ChevronIcon size={20} />
        </span>
      </button>
      {count > 0 && (
        <span className="pill absolute right-0 top-0 flex h-5 min-w-5 items-center justify-center bg-accent-fill px-1.5 text-[11.5px] font-bold leading-none tabular-nums text-white dark:bg-chip-on-ink dark:text-app">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </span>
  );
}

/**
 * In place of the message box where you can't write, as the phones' footers: a title (with a broken link when no
 * longer paired), what it means, and the way on, across the bottom on the panel.
 */
function ClosedFooter({
  title,
  unpaired = false,
  action,
  children,
}: {
  title: string;
  unpaired?: boolean;
  action?: { label: string; danger?: boolean; disabled?: boolean; onClick: () => void };
  children?: ReactNode;
}) {
  return (
    <div role="status" className="pointer-events-auto flex flex-col items-center bg-panel px-6 pt-[18px] pb-[max(14px,env(safe-area-inset-bottom))] text-center">
      <p className="m3 flex items-center text-[14px] font-semibold text-foreground">
        {unpaired && (
          <span className="mr-1.5 text-muted">
            <LinkOffIcon size={16} />
          </span>
        )}
        {title}
      </p>
      {children && <p className="mt-1 line-clamp-3 flex items-center justify-center gap-2 text-[13px] leading-[18px] tracking-[0.5px] text-muted">{children}</p>}
      {action &&
        (action.danger ? (
          <button onClick={action.onClick} className="m3 mt-3 h-14 w-full bg-danger text-[16px] font-semibold text-panel transition-[filter] sq-18 hover:brightness-95">
            {action.label}
          </button>
        ) : (
          <button
            onClick={action.onClick}
            disabled={action.disabled}
            className="m3 mt-3 w-full bg-accent-fill px-5 py-2.5 text-[14px] font-medium text-white transition-[filter] sq-12 hover:brightness-95 disabled:opacity-40"
          >
            {action.label}
          </button>
        ))}
    </div>
  );
}


/** Whether this browser keeps what's on screen in place as things above it change size (older Safari doesn't). */
const keepsPlace = typeof CSS !== "undefined" && CSS.supports("overflow-anchor", "auto");
/** How many rows from either end of what's loaded the next page is read: Android's PAGE of 50 messages ahead, about half that in rows of albums and runs. */
const PAGE_AHEAD_ROWS = 25;

interface RowActions {
  /** Opens the reaction bar over a message's bubble. */
  onReactAt: (message: Message, bubble: HTMLElement, point?: { x: number; y: number }) => void;
  /** Opens the Reactions sheet of a message, by id. */
  onOpenReactions: (id: string) => void;
  /** Whether a message can be reacted to here. */
  canReact: (message: Message) => boolean;
  onOpenMedia: (message: Message) => void;
  onOpenFolder: (message: Message) => void;
  onOpenFile: (message: Message) => void;
  onShareAgain: (message: Message) => void;
  onWant: (message: Message) => void;
  /** Saves someone's file read from its sender (filesOnSender). */
  onSave: (message: Message) => void;
  onRetry: (messages: Message[]) => void;
  onStream: (messages: Message[], what: "keep" | "stop" | "share") => Promise<void>;
  /** Its words or picture were copied from the bubble: its sender may hear so. */
  onCopied: (message: Message) => void;
  onCopyChoice: (message: Message) => void;
  onReply: (message: Message) => void;
  onLongPress: (message: Message) => void;
  onOpenSender: (deviceId: string) => void;
  onToggle: (message: Message) => void;
  onOpenAlbum: (messages: Message[], startId: string, item?: boolean) => void;
  onLongPressAlbum: (messages: Message[]) => void;
  onToggleMany: (messages: Message[]) => void;
  showMessage: (id: string) => boolean;
  /** A quoted message's mark and small picture, and whether it's your own; undefined when it isn't here. */
  quoteOf: (id: string) => QuotedLook | undefined;
}

/**
 * One message in the chat. Memoized: someone typing, or any other change elsewhere, doesn't redraw the
 * hundreds of messages already shown, only the ones whose own props changed.
 */
const MessageRow = memo(function MessageRow({
  message: m,
  caption,
  newDay,
  marks,
  startsRun,
  recent,
  own,
  groupLike,
  selecting,
  selected,
  nameOf,
  pinned,
  downloadUrl,
  previewUrl,
  thumbUrl,
  localPreview,
  receipt,
  actions,
  deletedCount,
  onSender = false,
  selfId,
}: RowLook & {
  message: Message;
  /** This device's id, for its own reaction's chip. */
  selfId?: string;
  /** Someone's file read from its sender: View and Save on its card. */
  onSender?: boolean;
  /** Text sent with this photo or video, drawn under it. */
  caption?: Message;
  pinned: boolean;
  downloadUrl: string;
  previewUrl: string;
  thumbUrl?: string;
  localPreview?: string;
  receipt?: Receipt;
  /** A run deleted for everyone together, drawn as this one line. */
  deletedCount?: number;
}) {
  const progress = useProgress(m.id);
  return (
    <RowShell
      at={m.createdAt}
      own={own}
      newDay={newDay}
      marks={marks}
      startsRun={startsRun}
      recent={recent}
      selecting={selecting}
      selected={selected}
      // A deleted message can't be picked: there's nothing left to copy, forward or delete.
      onToggle={() => !m.deleted && !m.removed && (caption ? actions.onToggleMany([m, caption]) : actions.onToggle(m))}
      onHold={() => !m.deleted && !m.removed && (caption ? actions.onLongPressAlbum([m, caption]) : actions.onLongPress(m))}
      label={`Select message from ${nameOf(m.senderId, m.senderName)}`}
    >
      <Bubble
        // With a caption, the bubble ends in its words and time, like WhatsApp, and its reactions are the caption's.
        message={caption ? { ...m, text: caption.text, createdAt: caption.createdAt, reactions: caption.reactions } : m}
        nameOf={nameOf}
        own={own}
        showSender={groupLike && !own && startsRun}
        first={startsRun}
        progress={progress}
        pinned={pinned}
        downloadUrl={downloadUrl}
        previewUrl={previewUrl}
        thumbUrl={thumbUrl}
        localPreview={localPreview}
        onOpenMedia={() => actions.onOpenMedia(m)}
        onOpenFolder={() => actions.onOpenFolder(m)}
        onOpenFile={m.attachment ? () => actions.onOpenFile(m) : undefined}
        onShareAgain={own && m.attachment?.status === "offline" && !m.attachment.folder ? () => actions.onShareAgain(m) : undefined}
        onWant={m.attachment?.status === "remote" && !m.attachment.wanted ? () => actions.onWant(m) : undefined}
        onSave={onSender && m.attachment ? () => actions.onSave(m) : undefined}
        onRetry={() => actions.onRetry([m])}
        onStream={m.attachment?.streamed ? (what) => actions.onStream([m], what) : undefined}
        onCopied={() => actions.onCopied(m)}
        onCopyChoice={() => actions.onCopyChoice(m)}
        onReply={() => actions.onReply(m)}
        onLongPress={() => {
          // iOS may already have started selecting under the finger; clear it before the menu opens.
          window.getSelection()?.removeAllRanges();
          if (caption) actions.onLongPressAlbum([m, caption]);
          else actions.onLongPress(m);
        }}
        onQuoteTap={actions.showMessage}
        quoted={m.replyTo && actions.quoteOf(m.replyTo.id)}
        receipt={receipt}
        avatar={rowAvatar(m, own, startsRun, groupLike, nameOf, actions)}
        deletedCount={deletedCount}
        selfId={selfId}
        // A bubble's reactions are its shown (last) message's, as on the phones: the caption's when it has one.
        onReact={actions.canReact(caption ?? m) ? (bubble, point) => actions.onReactAt(caption ?? m, bubble, point) : undefined}
        onOpenReactions={() => actions.onOpenReactions((caption ?? m).id)}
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
    nameOf,
    pinned,
    previewUrls,
    thumbUrls,
    localPreviews,
    receipt,
    senderAway,
    actions,
    selfId,
  }: RowLook & {
    messages: Message[];
    /** This device's id, for its own reaction's chip. */
    selfId?: string;
    /** Someone else's album whose sender isn't here now. */
    senderAway: boolean;
    /** Text sent with the album, drawn under its tiles. */
    caption?: Message;
    pinned: boolean;
    previewUrls: string[];
    thumbUrls: string[];
    localPreviews: (string | undefined)[];
    receipt?: Receipt;
  }) {
    const m = messages[0]!;
    const progress = useProgressOf(messages.map((x) => x.id));
    const senderName = nameOf(m.senderId, m.senderName);
    const picks = caption ? [...messages, caption] : messages;
    /** The message the album bubble shows last: what its reactions are on. */
    const shownLast = caption ?? messages[messages.length - 1]!;
    const tiles = messages.map(
      (x, i): AlbumTileData => ({
        message: x,
        src: localPreviews[i] ?? previewUrls[i]!,
        // The host's small picture, as the album's own grid shows: not while it's only here, nor of a GIF, which plays.
        ...(!localPreviews[i] && !movingName(x.attachment!) && { thumb: thumbUrls[i] }),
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
        own={own}
        newDay={newDay}
        marks={marks}
        startsRun={startsRun}
        recent={recent}
        selecting={selecting}
        selected={selected}
          onToggle={() => actions.onToggleMany(picks)}
        onHold={() => actions.onLongPressAlbum(picks)}
        label={`Select ${messages.length.toLocaleString()} photos and videos from ${senderName}`}
      >
        <Bubble
          // With a caption, the bubble ends in its words and time, like WhatsApp. Its reactions are its shown (last)
          // message's, as on the phones: the caption's, else the album's last.
          message={caption ? { ...m, text: caption.text, createdAt: caption.createdAt, reactions: caption.reactions } : { ...m, reactions: shownLast.reactions }}
          nameOf={nameOf}
          own={own}
          showSender={groupLike && !own && startsRun}
          first={startsRun}
          pinned={pinned}
          downloadUrl=""
          previewUrl=""
          album={{ tiles, senderAway, onOpen: (id, item) => actions.onOpenAlbum(messages, id, item) }}
          onStream={messages.some((x) => x.attachment?.streamed) ? (what) => actions.onStream(messages, what) : undefined}
          onRetry={() => actions.onRetry(messages)}
          onOpenMedia={() => actions.onOpenAlbum(messages, m.id)}
          onOpenFolder={() => {}}
          onReply={() => actions.onReply(m)}
          onLongPress={() => {
            window.getSelection()?.removeAllRanges();
            actions.onLongPressAlbum(picks);
          }}
          onQuoteTap={actions.showMessage}
          quoted={m.replyTo && actions.quoteOf(m.replyTo.id)}
          receipt={receipt}
          avatar={rowAvatar(m, own, startsRun, groupLike, nameOf, actions)}
          selfId={selfId}
          onReact={actions.canReact(shownLast) ? (bubble, point) => actions.onReactAt(shownLast, bubble, point) : undefined}
          onOpenReactions={() => actions.onOpenReactions(shownLast.id)}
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
  const messages = (n = 0) => `${n.toLocaleString()} message${n === 1 ? "" : "s"}`;
  switch (e.kind) {
    case "paired": return "Paired with this device";
    case "unpaired": return "Unpaired";
    case "history-asked": return `You asked ${name} for your chat history`;
    case "history-allowed": return `${name} is sending your chat history`;
    case "history-restored": return `${name} sent your chat history · ${e.count ? `${messages(e.count)} new` : "nothing new"}`;
    case "history-empty": return `${name} had no chat history to send`;
    case "history-declined": return `${name} declined to send your chat history`;
    case "history-asked-by": return `${name} asked for your chat history`;
    case "history-sent": return `You sent your chat history to ${name} · ${messages(e.count)}`;
    case "history-refused": return `You declined ${name}'s history request`;
    case "group-removed": return e.by && e.member ? `${e.by} removed ${e.member}` : undefined;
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
      ) : kind === "group-removed" ? (
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 11h-6" />
      ) : kind === "paired" ? (
        <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
      ) : (
        <path d="M17 7l3-3M4 20l3-3M9 4v2M4 9h2M15 20v-2M20 15h-2M10.5 13.5 7 17a3.5 3.5 0 0 1-5-5l3.5-3.5M13.5 10.5 17 7a3.5 3.5 0 0 0-5-5L8.5 5.5" />
      )}
    </svg>
  );
}

/** A row's spacing, its day divider, and while picking, its checkbox over the whole row. */
export function RowShell({
  at,
  newDay,
  marks,
  startsRun,
  recent,
  selecting,
  selected,
  onToggle,
  onHold,
  label,
  own = false,
  children,
}: {
  at: number;
  /** Your own: the picking mark sits on the left, in the room beside the bubble, as on the phones. */
  own?: boolean;
  newDay: boolean;
  marks?: readonly PairMark[];
  startsRun: boolean;
  recent: boolean;
  selecting: boolean;
  selected: boolean;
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
    <div className={recent ? "message-in" : ""}>
      {marks && <PairMarks key={marks[marks.length - 1]!.key} marks={marks} />}
      {newDay && <DayChip at={at} />}
      {/* As the phones' rows: 2 above and below inside the row (so a picked one is lit evenly), and 8 more before a new
          run; lit across the whole width when picked (a found or gone-to one flashes, see showMessage). */}
      <div
        {...hold}
        data-row
        className={`relative -mx-2.5 px-2.5 py-0.5 ${startsRun ? "mt-2" : ""} ${selecting ? "cursor-pointer [&_.quick-actions]:invisible" : ""} ${selected ? "bg-accent/15" : ""}`}
      >
        {selecting && (
          <>
            {/* The mark sits in the empty space beside the bubble, so nothing moves. */}
            <span className={`absolute top-1/2 z-10 -translate-y-1/2 ${own ? "left-4" : "right-4"}`}>
              <RoundPickMark on={selected} />
            </span>
            <button onClick={onToggle} aria-pressed={selected} aria-label={label} className="absolute inset-0 z-20" />
          </>
        )}
        {children}
      </div>
    </div>
  );
}

/** The day over its messages, as the phones' DayChip: a soft pill in small capitals, 16 above and 4 below. */
function DayChip({ at, top = 16 }: { at: number; top?: number }) {
  return (
    <p style={{ marginTop: top }} className="pill mx-auto mb-1 w-fit bg-panel/85 px-3 py-[5px] text-center text-[11px] font-semibold leading-6 tracking-[0.6px] text-muted uppercase">
      {formatDay(at)}
    </p>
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
          no limit, and it still opens here without leaving AirVite.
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

/** Streams stopped or shared again, as the pill says it: "3 media stream off", "…on", or "off/on" when it's some of each. */
/** Counted by bubble, as on the phones: an album is one. */
function streamNewsText(messages: readonly Message[]): string {
  const bubbles = new Map(messages.map((m) => [m.albumId ?? m.id, !!m.attachment?.stopped]));
  const off = [...bubbles.values()].filter(Boolean).length;
  const on = bubbles.size - off;
  return `${bubbles.size.toLocaleString()} media stream ${off && on ? "off/on" : off ? "off" : "on"}`;
}
