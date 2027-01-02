"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { GROUP_CHAT_ID, isAvailable, previewKind, type Attachment, type Message } from "@landrop/protocol";
import type { Progress } from "./progress";
// Live files used to twinkle; kept for a special case later.
// import { SparkleField } from "./sparkle-field";
import type { Receipt } from "./receipts";
import { VoicePlayer } from "./voice";
import { AudioCard, isVoiceName } from "./audio-card";
import { JsonViewer, parseJson } from "./json-viewer";
import { detectSnippet } from "./snippets";
import { SnippetViewer } from "./snippet-viewer";
import { AlbumTiles, PictureAway, useSeen, type AlbumTileData } from "./album";
import { onSenderNow, readFromSender } from "./lounge";
import { Img, isHeic } from "./heic";
import { canCopyPictures, copyPicture } from "./copy-picture";
import { Mentions } from "./mentions";
import { canOpenFile } from "./file-viewer";
import { ReactionChips } from "./reactions";
import {
  BottomSheet,
  ChevronIcon,
  ClockIcon,
  CopyIcon,
  EyeIcon,
  FolderIcon,
  ImageIcon,
  PlayIcon,
  ReplyIcon,
  MenuIcon,
  Marquee,
  SaveIcon,
  SmileyIcon,
  StreamIcon,
  PinIcon,
  TickIcon,
  TurningClockIcon,
  UploadProgress,
  colourFor,
  copyText,
  emojiOnlyCount,
  formatBytes,
  formatDay,
  formatTime,
  linkify,
  truncateLongText,
} from "./ui";

export const TIME_GAP_MS = 15 * 60 * 1000;
export const LONG_PRESS_MS = 450;
const SWIPE_TRIGGER_PX = 56;
const SWIPE_MAX_PX = 72;
/** Small labels over a photo or video: "GIF". */
const BADGE = "m3 pill pointer-events-none absolute bg-black/50 px-2 py-[3px] text-[11.5px] font-semibold text-white";

/** A message's words, with links, and in a group or the Lounge @names to tap, unless the press was a long press or swipe. */
function MessageWords({ text, own, biggerEmoji, allow }: { text: string; own: boolean; biggerEmoji: boolean; allow: () => boolean }) {
  const mentions = useContext(Mentions);
  const query = useContext(SearchWords);
  return linkify(text, own, biggerEmoji, mentions && { ...mentions, onTap: (who) => allow() && mentions.onTap(who) }, query);
}

/** What's typed in the chat's search box while searching: marked in every message that says it. */
export const SearchWords = createContext("");

/** A file card's icon and name: a button that opens the file when LANDrop can show it. */
function FileCardBody({ open, children }: { open?: () => void; children: ReactNode }) {
  if (!open) return <span className="flex min-w-0 flex-1 items-center gap-2.5">{children}</span>;
  return (
    <button onClick={open} className="flex min-w-0 flex-1 items-center gap-2.5 text-left" title="Open">
      {children}
    </button>
  );
}

interface Gesture {
  x: number;
  y: number;
  swiping: boolean;
  longPressed: boolean;
  /** Current swipe offset; read on release, where React state from this render would be stale. */
  dx: number;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * A file the host removed to free up space, in words: "Photo removed by Mac to free up space", or without who; one the
 * storage limit took, "Removed to save space".
 */
export function removedText(removed: NonNullable<Message["removed"]>, by?: string): string {
  if (removed.auto) return "Removed to save space";
  const kind = previewKind({ mimeType: removed.mimeType, size: 0 });
  const what =
    removed.mimeType === "image/gif"
      ? "GIF"
      : kind === "image"
        ? "Photo"
        : kind === "video"
          ? "Video"
          : kind === "audio" && removed.name.startsWith("Voice message")
            ? "Voice message"
            : `“${removed.name}”`;
  return `${what} removed${by ? ` by ${by}` : ""} to free up space`;
}

export function Bubble({
  message,
  nameOf,
  own,
  showSender,
  first = false,
  progress,
  downloadUrl,
  previewUrl,
  thumbUrl,
  localPreview,
  onReply,
  onLongPress,
  onQuoteTap,
  quoted,
  onOpenMedia,
  onOpenFolder,
  onOpenFile,
  onShareAgain,
  onWant,
  onSave,
  onRetry,
  onStream,
  onCopied,
  onCopyChoice,
  avatar,
  receipt,
  pinned = false,
  album,
  deletedCount = 1,
  browse = false,
  left,
  selfId,
  onReact,
  onOpenReactions,
}: {
  /** An album's first message; its reply quote and sender show, and swiping replies to it. */
  message: Message;
  nameOf: (id: string | undefined, fallback: string) => string;
  own: boolean;
  /** Group chats name the sender at the top of their run of messages, like WhatsApp. */
  showSender: boolean;
  /** The first of its run: its top corner on the sender's side is drawn in tight, as the bubble's tail. */
  first?: boolean;
  progress?: Progress;
  downloadUrl: string;
  previewUrl: string;
  /** A photo's small picture from the host, shown instead of its whole file. */
  thumbUrl?: string;
  /** Your own photo or video, from this device: shown while it uploads, instead of a file card. */
  localPreview?: string;
  onOpenMedia: () => void;
  onOpenFolder: () => void;
  /** Opens a PDF, text or code file in LANDrop's viewer; absent for files it can't show. */
  onOpenFile?: () => void;
  /** Your own streamed file that went offline: stream it again. */
  onShareAgain?: () => void;
  /** A Wi-Fi Lounge file kept on its sender's LANDrop: fetch it here. */
  onWant?: () => void;
  /**
   * Someone's file that stays on their device and is read from there (the browser guest page's view of the phone's
   * files): View and Save on its card, as the phones show a streamed file, and no second Save beside it.
   */
  onSave?: () => void;
  /** Your own file that didn't finish sending (or an album's): send it again. */
  onRetry?: () => void;
  /**
   * A file streamed between paired devices (this one, or every file of an album): save a copy of one streamed here,
   * or stop sharing or share again your own. Settles when it's done.
   */
  onStream?: (what: "keep" | "stop" | "share") => Promise<void>;
  /** Its words or picture were copied here. */
  onCopied?: () => void;
  /** The copy beside the words opens the Copy text or Save as .txt choice instead of copying at once. */
  onCopyChoice?: () => void;
  onReply: () => void;
  /** Press and hold, right-click, or the ⌄ button: the message's actions. */
  onLongPress: () => void;
  onQuoteTap: (id: string) => void;
  /** What its reply quotes, when that's here: its mark and small picture, and whether it's your own. */
  quoted?: { icon?: ReactNode; thumb?: ReactNode; self: boolean };
  /** Others' messages: their picture beside the first of a run, or the space it takes. */
  avatar?: ReactNode;
  /** Your own messages' ticks. */
  receipt?: Receipt;
  /** This is the chat's pinned message: a pin shows beside its time. */
  pinned?: boolean;
  /** Photos and videos sent together: drawn as tiles, with the last one's time and ticks. */
  album?: { tiles: AlbumTileData[]; onOpen: (id: string, item?: boolean) => void; senderAway?: boolean };
  /** Messages deleted for everyone together (an album), drawn as this one deleted line. */
  deletedCount?: number;
  /** Only to look at (Deleted for me): no swipe, no ⌄ actions, no Copy or Save beside it. */
  browse?: boolean;
  /** Said before its time: how long Deleted for me keeps it ("21 days left"). */
  left?: string;
  /** This device's id: its own reaction's chip is highlighted. */
  selfId?: string;
  /**
   * Opens the reaction bar over this bubble (its element, and where it was pressed): from the 😊 beside it on hover, a
   * right-click, or a press and hold. Absent where it can't be reacted to.
   */
  onReact?: (bubble: HTMLElement, point?: { x: number; y: number }) => void;
  /** A press on its reactions' chips: the Reactions sheet. */
  onOpenReactions?: () => void;
}) {
  const a = album ? undefined : message.attachment;
  const senderName = nameOf(message.senderId, message.senderName);
  const [dx, setDx] = useState(0);
  const gesture = useRef<Gesture | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  /** Set when the last press was a long press or swipe, so its trailing click doesn't also open the photo. */
  const gestureConsumedClick = useRef(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  /** A message that is JSON gets a button that opens it full screen, formatted. */
  const json = useMemo(() => (message.text ? parseJson(message.text) : undefined), [message.text]);
  const [viewingJson, setViewingJson] = useState(false);
  /** A curl command, code or Markdown gets the same kind of button. */
  const snippet = useMemo(() => (json === undefined && message.text ? detectSnippet(message.text) : undefined), [json, message.text]);
  const [viewingSnippet, setViewingSnippet] = useState(false);
  /** Marks a live file; pressing it says what streamed means. */
  const hasViewer = json !== undefined || snippet !== undefined;
  const longText = message.text ? truncateLongText(message.text) : undefined;
  const shortText = expanded ? undefined : longText;
  /** As on the phones: a single emoji alone shows big and sits on the wall, with no bubble behind it; two or more are text in a bubble. */
  const emojis = message.text ? emojiOnlyCount(message.text) : 0;
  const bare = emojis === 1 && !message.attachment && !album && !message.replyTo;
  const emojiSize = bare ? "text-[48px] leading-[56px] pb-5" : "";
  /** Your own solid bubble: its ink is white, so whatever's on it is drawn for that. */
  const solid = own && !bare;
  /** The bubble's corners, with its tail on the first of a run, as on the phones. */
  const shape = `rounded-(--bubble-radius) ${first ? (own ? "rounded-tr-(--bubble-tail)" : "rounded-tl-(--bubble-tail)") : ""}`;
  /** A button inside the bubble that reads as a link: blue on theirs, the read ticks' pale sky on your own. */
  const linkButton = solid ? "text-[#b5eaff] hover:bg-black/10" : "text-[#02679f] hover:bg-black/5 dark:text-[#9ddcf8] dark:hover:bg-black/20";
  // Previews only once the host has verified the bytes (or live from the sender), or straight away from
  // the sender's own copy; formats this browser can't show fall back to the file card.
  const uploading = a?.status === "uploading" && !!localPreview;
  // A Wi-Fi Lounge file: where it is, or that it's no longer offered.
  const ended = !!a && (!!a.stopped || (!!a.expiresAt && a.expiresAt <= Date.now()));
  const lounge = a && loungeStatus(a, own, senderName, ended);
  // Someone's Lounge photo or video still on their device: shown read from there, once it comes near the screen. If it
  // can't be (they went away), its sender's small preview.
  const fromSender = !album && readFromSender(message);
  const [near, seen] = useSeen(fromSender);
  // Streamed to this laptop, its sender here: Save keeps a copy here, read whole from them, as on the phones; its ring
  // shows how far it's got, and nothing offers to save it again meanwhile.
  const keep = !own && !album && a?.streamed && a.status === "live" && !a.stopped && onStream ? () => void onStream("keep") : undefined;
  const keeping = !!keep && !!progress;
  // Someone's Lounge PDF or text file still on their device: View reads it from there in the app's reader, kept nowhere.
  const viewable = !album && !!onOpenFile && (onSave || keep ? !!a && canOpenFile(a.name, a.mimeType, true) : onSenderNow(message)) && !a?.away;
  /**
   * Someone's Wi-Fi Lounge photo or video not here yet, as the phones draw it: "Stream" in a strip over it (offline while
   * its sender is away or can't be read from, or that it comes when they're back), then the picture alone; a click on it
   * while they're away asks for it.
   */
  const loungeMedia =
    !own && !!a && message.chatId === GROUP_CHAT_ID && !ended && (a.status === "remote" || a.status === "uploading") && (a.mimeType.startsWith("image/") || a.mimeType.startsWith("video/"));
  const loungeStrip = "Stream" + (a?.status === "uploading" ? "" : a?.wanted ? " · comes when they're back" : a?.away || previewFailed ? " · offline" : "");
  // A stream stopped by its sender (you or them): its picture stays where it was, softly blurred, as on the phones,
  // rather than swapped for something else and back each time it's stopped and shared again.
  const stoppedStream = !!a?.streamed && !!a.stopped;
  const preview = a && (isAvailable(a) || uploading || fromSender || stoppedStream) && !previewFailed ? previewKind(a) : undefined;
  // Read from its sender (a Lounge file, a stream, or a file too big to upload played live) and it failed: most likely
  // they're out of reach for a moment. It's tried again a little later, and again less often, so it comes back by itself
  // once they're here, as an album's tiles do.
  const liveFromSender = fromSender || a?.status === "live";
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!previewFailed || !liveFromSender || stoppedStream) return;
    const timer = setTimeout(() => {
      setPreviewFailed(false);
      setAttempt((n) => n + 1);
    }, Math.min(30_000, 3_000 * 2 ** Math.min(attempt, 4)));
    return () => clearTimeout(timer);
  }, [previewFailed, liveFromSender, stoppedStream, attempt]);
  // A photo shows the host's small picture of it, a few dozen KB rather than the whole file; a GIF or sticker plays, so
  // it's read whole, and where the host can't make one, the file is, as before.
  const [thumbGone, setThumbGone] = useState(false);
  const small = !localPreview && !thumbGone && !!thumbUrl && !!a && previewKind(a) === "image" && !movingName(a) ? thumbUrl : undefined;
  const mediaUrl = localPreview ?? small ?? previewUrl;
  // A video's still, likewise: nothing of the video is read until it's played.
  const videoStill = !localPreview && !thumbGone && !!thumbUrl && !!a && previewKind(a) === "video" ? thumbUrl : undefined;
  // A video with its sender's still shows that, shaped by it, as on the phones: the video isn't read until it's played.
  const stillOnly = !!a?.thumb && !localPreview;
  // A photo's or video's own shape once it has loaded (when the message didn't say), and its sender's preview's.
  const [loaded, setLoaded] = useState<{ src: string; ratio: number }>();
  const pictureLoaded = loaded?.src === mediaUrl;
  const [thumbRatio, setThumbRatio] = useState<number>();
  // The host lets its sender's preview go once the file is here, a moment before the picture is drawn: the last one is kept.
  const [sentPreview, setSentPreview] = useState(a?.thumb);
  if (a?.thumb && a.thumb !== sentPreview) setSentPreview(a.thumb);
  /** As the phones' Picture: the shape it was sent with (else its own, else `fallback`), never taller than 4:5. */
  const pictureShape = (fallback: number) => Math.max(0.8, a?.ratio ?? (pictureLoaded && Number.isFinite(loaded.ratio) && loaded.ratio > 0 ? loaded.ratio : fallback));
  // Someone else's photo or video on its way, or a Lounge one not read from its sender: its sender's small preview.
  const arriving = !!a && !!a.thumb && !preview && (loungeMedia || (message.chatId !== GROUP_CHAT_ID && (a.status === "uploading" || a.status === "offline")));
  /** Photos and videos fill the bubble; voice messages sit inside it like text. */
  const media = !!album || preview === "image" || preview === "video" || arriving;
  // An album says it's sending while any of it is, and a failed one shows, like a single photo's; its time is its last one's.
  const albumLast = album?.tiles[album.tiles.length - 1]!.message;
  const albumStatuses = album?.tiles.map((t) => t.message.attachment!.status);
  const status = albumStatuses
    ? albumStatuses.includes("uploading") ? "uploading" : albumStatuses.includes("failed") ? "failed" : albumLast!.attachment!.status
    : a?.status;
  const at = albumLast && !message.text ? albumLast.createdAt : message.createdAt;
  const meta = <Meta at={at} own={own} bare={bare} status={status} receipt={receipt} pinned={pinned} edited={!!message.editedAt} left={left} waiting={!!message.waiting} />;
  /** Didn't go: a file that stopped part way. WhatsApp's red "!" sits beside the bubble instead of its copy, as on the phones. */
  const failed = own && status === "failed";
  /** A picture with no words: its time and ticks under it, in the bubble, as under words; never over it, as on the phones. */
  const metaBelow = media && !message.text;

  // Swipe right to reply; swipe left, or press and hold, for the actions. Vertical drags stay with the page scroll.
  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const g: Gesture = { x: e.clientX, y: e.clientY, swiping: false, longPressed: false, dx: 0 };
      g.timer = setTimeout(() => {
        g.longPressed = true;
        navigator.vibrate?.(10);
        onLongPress();
        if (bubbleRef.current) onReact?.(bubbleRef.current, { x: g.x, y: g.y });
      }, LONG_PRESS_MS);
      gesture.current = g;
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      const g = gesture.current;
      if (!g) return;
      const mx = e.clientX - g.x;
      const my = e.clientY - g.y;
      if (Math.abs(mx) > 8 || Math.abs(my) > 8) clearTimeout(g.timer);
      if (!browse && !g.swiping && !g.longPressed && Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my) * 1.5) {
        g.swiping = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      if (g.swiping) {
        g.dx = Math.max(-SWIPE_MAX_PX, Math.min(mx, SWIPE_MAX_PX));
        setDx(g.dx);
      }
    },
    onPointerUp: () => {
      const g = gesture.current;
      if (!g) return;
      clearTimeout(g.timer);
      gestureConsumedClick.current = g.longPressed || g.swiping;
      if (g.swiping && g.dx >= SWIPE_TRIGGER_PX) {
        navigator.vibrate?.(10);
        onReply();
      } else if (g.swiping && g.dx <= -SWIPE_TRIGGER_PX) {
        navigator.vibrate?.(10);
        onLongPress();
      }
      setDx(0);
      gesture.current = null;
    },
    onPointerCancel: () => {
      clearTimeout(gesture.current?.timer);
      gesture.current = null;
      setDx(0);
    },
    // Right-click on computers; on Android a long press also fires this, which the timer has already handled.
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      if (gesture.current?.longPressed) return;
      onLongPress();
      if (bubbleRef.current) onReact?.(bubbleRef.current, { x: e.clientX, y: e.clientY });
    },
  };

  // Someone's Wi-Fi Lounge file they removed for everyone (stopped sharing) before it was fetched here: no name or
  // preview of what can no longer be had. One already fetched stays as it is.
  const loungeRemoved = !own && !!a?.stopped && a.status !== "ready" && !a.streamed;
  // Removed for everyone, or its file removed by the host to free up space: only that it was there stays, with
  // nothing to reply to, copy or open.
  if (message.deleted || message.removed || loungeRemoved) {
    return (
      <div id={`message-${message.id}`} className={`relative flex items-center ${own ? "flex-row-reverse justify-start" : "justify-start"}`}>
        {avatar && <span className="mr-2 shrink-0 self-start">{avatar}</span>}
        <div
          data-bubble
          // As the phones' DeletedBubble: 320 wide at most, the words kept clear of the time, which sits in the corner.
          className={`relative flex max-w-[min(320px,85%)] ${shape} px-3 pb-1.5 pt-2 text-(length:--chat-text) leading-(--chat-leading) tracking-normal ${
            own ? "bg-bubble-out text-bubble-out-ink" : "bg-bubble-in text-foreground"
          }`}
        >
          <span className="min-w-0 italic">
            {message.removed
              ? removedText(message.removed, nameOf(message.removed.by, "the host"))
              : loungeRemoved
                ? "Removed"
                : deletedCount > 1
                ? own
                  ? `You deleted ${deletedCount.toLocaleString()} messages`
                  : `${deletedCount.toLocaleString()} messages were deleted`
                : own
                ? "You deleted this message"
                : "This message was deleted"}
          </span>
          <span aria-hidden className="invisible ml-3 h-0 shrink-0 overflow-hidden">
            <Meta at={message.createdAt} own={own} left={left} />
          </span>
          <span className="absolute bottom-1 right-3">
            <Meta at={message.createdAt} own={own} left={left} />
          </span>
        </div>
      </div>
    );
  }

  const reactions = message.reactions?.length && !browse ? message.reactions : undefined;
  return (
    <div
      id={`message-${message.id}`}
      // Room under the bubble for its reactions' chips, which hang off its bottom edge.
      className={`group/row relative flex items-center ${own ? "flex-row-reverse justify-start" : "justify-start"} ${reactions ? "pb-[18px]" : ""}`}
    >
      <span aria-hidden className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted" style={{ opacity: Math.min(1, Math.max(0, dx) / SWIPE_TRIGGER_PX) }}>
        <ReplyIcon size={22} />
      </span>
      {/* Swiping left shows the actions, like press and hold. */}
      <span aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted" style={{ opacity: Math.min(1, Math.max(0, -dx) / SWIPE_TRIGGER_PX) }}>
        <MenuIcon size={22} />
      </span>
      {avatar && <span className="mr-2 shrink-0 self-start">{avatar}</span>}
      <div
        {...handlers}
        ref={bubbleRef}
        data-bubble
        aria-label={own ? undefined : `${senderName}:`}
        style={{ transform: dx ? `translateX(${dx}px)` : undefined }}
        // "isolate" lets a live file's sparkles (see SparkleField below) sit between the bubble colour and its content.
        className={`group relative isolate min-w-0 touch-pan-y touch-pinch-zoom ${shape} text-(length:--chat-text) leading-(--chat-leading) tracking-normal select-none [-webkit-touch-callout:none] [-webkit-user-select:none] ${
          // As the phones: 85% of the row at most, and 44 clear of its far side for the copy button, less the avatar's
          // column (32 and 8) where there is one. A picture's bubble is no wider than the picture can be (330 and its
          // frame), so a long quote or name over it can't leave the picture short of the bubble's edge.
          avatar ? "max-w-[calc(min(85%,100%-44px)-40px)]" : "max-w-[min(85%,100%-44px)]"
        } ${media ? "md:max-w-[min(85%,100%-84px,338px)]" : ""} ${
          dx ? "" : "transition-transform"
        } ${bare ? "text-foreground" : own ? "bg-bubble-out text-bubble-out-ink" : "bg-bubble-in text-foreground"} ${
          // Media fills the bubble with a thin frame. With sparkles, live media took a wider one ("p-2") so they showed.
          media ? "p-1" : "min-w-[76px] px-3 pb-1.5 pt-2"
        }`}
      >
        {/* WhatsApp's ⌄ on hover: the same actions as press and hold. */}
        {!browse && <button
          onClick={onLongPress}
          aria-label="Message actions"
          className="absolute right-1 top-1 z-10 hidden size-6 items-center justify-center rounded-full bg-inherit text-muted opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 md:flex"
        >
          <ChevronIcon />
        </button>}
        {showSender && (
          <p className="m3 truncate text-[13px] font-semibold" style={{ color: colourFor(message.senderId ?? senderName) }}>
            {senderName}
          </p>
        )}
        {message.replyTo && <Quote reply={message.replyTo} quoted={quoted} nameOf={nameOf} solid={solid} media={media} onTap={() => onQuoteTap(message.replyTo!.id)} />}
        {/* Streamed: said in a strip of its own over the picture or file, never on it, as on the phones; an album with
            any of it streamed says how many. */}
        {onStream && (album ? album.tiles.some((t) => t.message.attachment?.streamed) : a?.streamed) && (
          <StreamStrip messages={album ? album.tiles.map((t) => t.message) : [message]} own={own} media={media} act={onStream} allow={() => !gestureConsumedClick.current} />
        )}
        {loungeMedia && (preview || arriving) && (
          <div className="m3 flex items-center gap-1.5 px-2 pb-1.5 pt-1 text-[13px] font-semibold">
            <StreamIcon size={16} />
            <span className="truncate">{loungeStrip}</span>
          </div>
        )}
        {album && <AlbumTiles tiles={album.tiles} senderAway={album.senderAway} onOpen={(id, item) => !gestureConsumedClick.current && album.onOpen(id, item)} />}
        {a && preview === "image" && (
          <div ref={near} className={`relative ${streamBlur(stoppedStream)}`}>
            <Img
              heic={!small && isHeic(a.mimeType, a.name)}
              // Stopped before it was read here: its sender's small preview, as nothing more can be read. A GIF or sticker
              // stopped is still too, its preview under the blur, not playing on.
              src={seen && !(stoppedStream && !own && (!pictureLoaded || movingName(a))) ? mediaUrl : undefined}
              alt={a.name}
              loading="lazy"
              draggable={false}
              onError={() => (small ? setThumbGone(true) : setPreviewFailed(true))}
              onLoad={(e) => setLoaded({ src: mediaUrl, ratio: e.currentTarget.naturalWidth / e.currentTarget.naturalHeight })}
              onClick={() => !gestureConsumedClick.current && !(stoppedStream && !own) && onOpenMedia()}
              style={{
                aspectRatio: pictureShape(thumbRatio ?? 4 / 3),
                // Its sender's small preview behind it until the sharp one is here.
                ...(sentPreview && (fromSender || stoppedStream || !pictureLoaded) && { backgroundImage: `url("${sentPreview}")`, backgroundSize: "cover", backgroundPosition: "center" }),
              }}
              // As the phones: the bubble's width at its own shape, a tall one cut to 4:5.
              className="block w-[330px] max-w-full cursor-zoom-in rounded-(--media-radius) bg-field object-cover"
            />
            {/* Stopped before it was read here, with no preview: nothing to read, so its place stays still. */}
            {!pictureLoaded && !sentPreview && (stoppedStream && !own ? <PictureAway /> : <PictureLoading />)}
            {((loungeMedia && a.status === "uploading") || keeping) && <Fetching size={a.size} progress={progress} />}
            {/* GIFs already loop in the bubble; the badge says why it's moving. */}
            {a.mimeType === "image/gif" && <span className={`${BADGE} ${a.status === "live" ? "left-11" : "left-2"} top-2`}>GIF</span>}
          </div>
        )}
        {a && preview === "video" && (
          // Relative, so a live video's stream button sits over it without nesting inside the play button.
          <div ref={near} className={`relative ${streamBlur(stoppedStream)}`}>
            <button
              onClick={() => !gestureConsumedClick.current && !(stoppedStream && !own) && onOpenMedia()}
              aria-label={`Play ${a.name}`}
              style={{ aspectRatio: pictureShape(16 / 10) }}
              className="relative block w-[330px] max-w-full overflow-hidden rounded-(--media-radius) bg-field"
            >
              {/* A still frame; it plays full screen. "#t=0.1" makes iOS Safari show that frame instead of a blank box. */}
              {videoStill ? (
                // eslint-disable-next-line @next/next/no-img-element -- the host's thumbnail, already small
                <img
                  src={videoStill}
                  alt=""
                  loading="lazy"
                  draggable={false}
                  onError={() => setThumbGone(true)}
                  onLoad={(e) => setLoaded({ src: mediaUrl, ratio: e.currentTarget.naturalWidth / e.currentTarget.naturalHeight })}
                  className="pointer-events-none block size-full object-cover"
                />
              ) : stillOnly ? (
                // eslint-disable-next-line @next/next/no-img-element -- a data URL that came with the message
                <img
                  src={a.thumb}
                  alt=""
                  draggable={false}
                  onLoad={(e) => setLoaded({ src: mediaUrl, ratio: e.currentTarget.naturalWidth / e.currentTarget.naturalHeight })}
                  className="pointer-events-none block size-full object-cover"
                />
              ) : (
                <video
                  src={seen ? `${mediaUrl}#t=0.1` : undefined}
                  poster={fromSender ? a.thumb : undefined}
                  muted
                  playsInline
                  preload="metadata"
                  onError={() => setPreviewFailed(true)}
                  onLoadedData={(e) => setLoaded({ src: mediaUrl, ratio: e.currentTarget.videoWidth / e.currentTarget.videoHeight })}
                  className="pointer-events-none block size-full object-cover"
                />
              )}
              {!pictureLoaded && !((fromSender || stillOnly) && a.thumb) && <PictureLoading />}
              {/* Only the play mark, as on the phones: no length over the picture. */}
              {(loungeMedia && a.status === "uploading") || keeping ? (
                <Fetching size={a.size} progress={progress} />
              ) : (
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="flex size-[54px] items-center justify-center rounded-full bg-black/45 text-white">
                    <PlayIcon size={27.5} />
                  </span>
                </span>
              )}
            </button>
          </div>
        )}
        {a && preview === "audio" && (
          <div className={message.text ? "mb-1" : ""}>
            <div className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                {isVoiceName(a.name) ? (
                  <VoicePlayer id={message.id} src={previewUrl} seconds={a.seconds} own={own} onError={() => setPreviewFailed(true)} />
                ) : (
                  // An audio file, as the phones' card: its name, and full screen a click away.
                  <AudioCard
                    id={message.id}
                    name={a.name}
                    src={previewUrl}
                    seconds={a.seconds}
                    size={a.size}
                    own={own}
                    from={own ? "You" : senderName}
                    when={`${formatDay(message.createdAt)}, ${formatTime(message.createdAt)}`}
                    allow={() => !gestureConsumedClick.current}
                    onError={() => setPreviewFailed(true)}
                  />
                )}
              </div>
            </div>
            {!message.text && <div className="-mt-4 flex justify-end">{meta}</div>}
          </div>
        )}
        {a && arriving && (
          // The picture's own shape at the width it will have, so nothing moves when it lands.
          <div className="relative w-[330px] max-w-full">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL that came with the message */}
            <img
              src={a.thumb}
              alt={a.name}
              draggable={false}
              onLoad={(e) => setThumbRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
              // A Lounge one whose sender is away: a click asks for it, and it comes once they're back.
              onClick={loungeMedia && onWant ? () => !gestureConsumedClick.current && onWant() : undefined}
              // As the phones: its preview's shape (a tall one cut to 4:5), on rounder corners than a picture here.
              style={{ aspectRatio: thumbRatio ? Math.max(0.8, thumbRatio) : undefined }}
              className={`block min-h-24 w-full rounded-[14px] bg-field object-cover ${loungeMedia && onWant ? "cursor-pointer" : ""}`}
            />
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
              {a.status === "offline" || (loungeMedia && a.status !== "uploading") ? (
                // A video shows as one; where a streamed one is said in its strip; any other, that its sender is away.
                a.mimeType.startsWith("video/") && (
                  <span className="flex size-[54px] items-center justify-center rounded-full bg-black/45 text-white">
                    <PlayIcon size={27.5} />
                  </span>
                )
              ) : (
                <UploadRing size={a.size} progress={progress} label="Arriving" />
              )}
            </span>
            {a.status === "offline" && !a.streamed && <span className={`${BADGE} bottom-2 left-2`}>{senderName} is offline</span>}
          </div>
        )}
        {a && !preview && !arriving && (
          <div
            // Its own comfortable width, but never wider than the bubble: a narrow chat column shrinks it, and a wider
            // quote over it stretches it, so its time sits at the bubble's edge (min-w-full only acts once laid out).
            className={`flex w-60 min-w-full max-w-full flex-col gap-1 md:w-72 ${message.text ? "mb-1" : ""}`}
          >
            {/* A photo or video not here yet: its sender's small preview, so you know what it is first; none once it's gone. */}
            {a.thumb && a.status !== "ready" && !ended && (
              <div className="relative -mx-1 overflow-hidden rounded-md bg-black/5 dark:bg-black/20">
                <img src={a.thumb} alt="" draggable={false} className="block max-h-64 w-full object-cover" />
                {a.mimeType.startsWith("video/") && (
                  <span className="absolute inset-0 flex items-center justify-center">
                    <span className="flex size-11 items-center justify-center rounded-full bg-black/55 text-white">
                      <PlayIcon />
                    </span>
                  </span>
                )}
              </div>
            )}
            {/* As on the phones: the file's page, name and size straight on the bubble, with no card behind them. */}
            {/* Someone's Lounge file whose sender is away: quieter, as on the phones; a click asks for it, to come once they're back. */}
            <div className={`flex items-center gap-3.5 pb-1 pl-1 pr-0.5 pt-1.5 ${a.away ? "opacity-55" : ""}`}>
              {/* A PDF, text or code file opens in LANDrop's viewer when its card is pressed; any other asks to save it. */}
              <FileCardBody
                open={
                  a.away && onWant && !ended
                    ? () => !gestureConsumedClick.current && onWant()
                    : a.folder || !(isAvailable(a) || viewable) || !onOpenFile
                      ? undefined
                      : () => !gestureConsumedClick.current && onOpenFile()
                }
              >
              {a.folder ? (
                <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-[#ffbc38] text-white">
                  <FolderIcon size={24} />
                </span>
              ) : (
                <DocPage name={a.name} onOwnBubble={solid} />
              )}
              <div className="min-w-0 flex-1">
                {/* Long names wrap at their words; only one with no break in it at all is cut anywhere. */}
                <p className="line-clamp-2 text-[15px] font-semibold leading-5 tracking-[0.5px] break-words [overflow-wrap:anywhere]">{a.folder ? a.name.replace(/\.zip$/, "") : a.name}</p>
                {/* Faded on theirs; full white on your own solid bubble, where anything fainter drops under 4.5:1. */}
                <p className={`m3 mt-0.5 truncate text-[12.5px] ${a.status === "failed" ? (solid ? "" : "text-danger") : solid ? "" : "opacity-60"}`}>
                  {a.folder ? `${a.folder.files.toLocaleString()} ${a.folder.files === 1 ? "file" : "files"} · ` : `${extension(a.name).toUpperCase().slice(0, 4)} · `}
                  {formatBytes(a.size)}
                  {a.status === "failed" && " · didn't finish sending"}
                  {a.status === "live" && (own ? " · live from this device, keep AirVite open" : " · live while the sender is online")}
                  {a.status === "offline" && " · offline"}
                  {lounge && ` · ${lounge}`}
                </p>
              </div>
              </FileCardBody>
            </div>
            {/* Folders open inside LANDrop, like a folder on the computer; the zip is the secondary way. */}
            {a.folder && isAvailable(a) && (
              <button
                onClick={() => !gestureConsumedClick.current && onOpenFolder()}
                className={`-mx-1 rounded-md py-2 text-[14px] font-medium ${linkButton}`}
              >
                Open folder
              </button>
            )}
            {(a.status === "uploading" || keeping) && <UploadProgress size={a.size} progress={progress} />}
            {a.status === "remote" && a.wanted && (
              // Said quietly under it, as a note rather than part of the file, as on the phones.
              <p className="mx-0.5 mt-1 flex items-center gap-[7px] rounded-[10px] bg-current/6 px-2.5 py-[7px] text-[12px] leading-4">
                <ClockIcon size={14} />
                <span className="min-w-0 flex-1">Arrives on its own when {senderName} is back</span>
              </p>
            )}
            {/* Its sender here: look at it from them, or keep it here, as the phones' View and Save. */}
            {(onWant || onSave || keep) && !keeping && !ended && !a.away && (
              <div className="flex gap-2 px-0.5 pb-0.5 pt-1.5">
                {viewable && (
                  <button
                    onClick={() => !gestureConsumedClick.current && onOpenFile?.()}
                    className="pill flex h-[38px] flex-1 items-center justify-center gap-[7px] bg-current/8 transition-colors hover:bg-current/14"
                  >
                    <EyeIcon size={17} />
                    <span className="m3 text-[14px] font-semibold">View</span>
                  </button>
                )}
                <button
                  onClick={() => !gestureConsumedClick.current && (onWant ?? onSave ?? keep)?.()}
                  className="pill flex h-[38px] flex-1 items-center justify-center gap-[7px] bg-accent-fill text-white"
                >
                  <SaveIcon size={17} />
                  <span className="m3 text-[14px] font-semibold">{viewable ? "Save" : "Save a copy"}</span>
                </button>
              </div>
            )}
            {a.status === "offline" && !a.streamed && (
              <p className="text-[13px] leading-[18px] opacity-75">
                {own
                  ? onShareAgain
                    ? "You went offline, so this stopped streaming. Share it again to make it available."
                    : "You went offline, so this stopped streaming. Send the folder again to share it."
                  : `${senderName} went offline. It opens again when they share it again.`}
              </p>
            )}
            {onShareAgain && (
              <button
                onClick={() => !gestureConsumedClick.current && onShareAgain()}
                className={`-mx-1 rounded-md py-2 text-[14px] font-medium ${linkButton}`}
              >
                Share again
              </button>
            )}
            {!message.text && <div className="flex justify-end pt-0.5">{meta}</div>}
          </div>
        )}
        {/* Words come under what they're sent with, as a caption, as on the phones. */}
        {message.text && (
          // WhatsApp-style time: floated into the last line when it fits, otherwise wrapped onto its own line.
          // Under a photo the bubble's edge is only the frame's 3px, so a caption holds its time inside it (flow-root,
          // no overhang) with a little room below, rather than letting it sit on the edge.
          <p className={`relative whitespace-pre-wrap wrap-break-word ${media ? "px-2 pb-1 pt-1.5" : a ? "pl-0.5 pt-2" : ""} ${emojiSize}`}>
            <MessageWords text={shortText ?? message.text} own={own} biggerEmoji={false} allow={() => !gestureConsumedClick.current} />
            {longText !== undefined && (
              <>
                {expanded ? "  " : "… "}
                <button onClick={() => setExpanded(!expanded)} className={`font-semibold ${solid ? "text-[#b5eaff]" : "text-[#02679f] dark:text-[#9ddcf8]"}`}>
                  {expanded ? "Read less" : "Read more"}
                </button>
              </>
            )}
            {/* With a JSON button below, the time goes under that instead. */}
            {!hasViewer && (
              <>
                {/* Exactly the time's room at the end (and 12 more), so it sits on the last line when that has space and
                    wraps below it when it doesn't, never over the words. Big emoji have theirs below them, as on the phones. */}
                {!bare && (
                  <span aria-hidden className="invisible ml-3 inline-flex h-0 overflow-hidden align-bottom">
                    {meta}
                  </span>
                )}
                <span className={`absolute ${media ? "bottom-0.5 right-2" : "-bottom-0.5 right-0"}`}>{meta}</span>
              </>
            )}
          </p>
        )}
        {json !== undefined && (
          <button
            onClick={() => !gestureConsumedClick.current && setViewingJson(true)}
            className="mt-2 flex w-full min-w-44 items-center justify-center gap-1.5 rounded-lg bg-black/5 px-3 py-2 text-[14px] font-medium hover:bg-black/10 dark:bg-black/20 dark:hover:bg-black/30"
          >
            <span aria-hidden className="font-mono text-[13px] opacity-70">
              {"{ }"}
            </span>
            View JSON
          </button>
        )}
        {snippet && (
          <button
            onClick={() => !gestureConsumedClick.current && setViewingSnippet(true)}
            className="mt-2 flex w-full min-w-44 items-center justify-center gap-1.5 rounded-lg bg-black/5 px-3 py-2 text-[14px] font-medium transition-colors hover:bg-black/10 dark:bg-black/20 dark:hover:bg-black/30"
          >
            <span aria-hidden className="font-mono text-[13px] opacity-70">
              {snippet.kind === "markdown" ? "M↓" : "</>"}
            </span>
            {snippet.label}
          </button>
        )}
        {hasViewer && <div className="mt-1.5 -mb-0.5 flex justify-end">{meta}</div>}
        {metaBelow && <div className="flex justify-end px-2 pb-0.5 pt-1">{meta}</div>}
        {/* Live files used to twinkle; kept for a special case later.
        {a?.status === "live" && (
          <span className="absolute inset-0 -z-10 rounded-[inherit]">
            <SparkleField />
          </span>
        )} */}
        {reactions && (
          <ReactionChips
            reactions={reactions}
            selfId={selfId}
            onOpen={() => onOpenReactions?.()}
            className={`absolute -bottom-[20px] z-[1] ${own ? "right-2.5" : "left-2.5"}`}
          />
        )}
      </div>
      {/* WhatsApp's 😊 beside the bubble on hover: the reaction bar, as press and hold or a right-click open it. */}
      {onReact && !browse && (
        <button
          type="button"
          onClick={() => bubbleRef.current && onReact(bubbleRef.current)}
          aria-label="React"
          title="React"
          className="mx-1 hidden size-8 shrink-0 items-center justify-center rounded-full text-muted opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100 md:flex"
        >
          <SmileyIcon size={20} />
        </button>
      )}
      {failed && (
        <button
          type="button"
          aria-label="Send again"
          title="Didn't finish sending. Send again"
          disabled={browse}
          onClick={onRetry}
          className="flex size-9 shrink-0 items-center justify-center rounded-full enabled:cursor-pointer enabled:active:opacity-60"
        >
          <AlertDot />
        </button>
      )}
      {!browse && !failed && <QuickActions
        text={message.text}
        picture={a && isAvailable(a) && previewKind(a) === "image" ? downloadUrl : undefined}
        // A file read from its sender has Save copy on its card: no second save beside it, as on the phones.
        // One streamed here keeps a copy instead (Save on its card, or beside a photo, video or song), and none while it does.
        save={
          keep
            ? !keeping && preview ? { url: downloadUrl, name: a!.name, label: saveLabel(a!), keep } : undefined
            : a && isAvailable(a) && !((fromSender || onSave) && !["image", "video"].includes(previewKind(a) ?? "")) ? { url: downloadUrl, name: a.name, label: saveLabel(a) } : undefined
        }
        upload={(uploading && preview) || (keeping && preview === "audio") ? { size: a!.size, progress } : undefined}
        onCopied={onCopied}
        onCopyChoice={onCopyChoice}
      />}
      {/* Outside the bubble: React passes a portal's events up through its parents, and the bubble's would start a long press. */}
      {viewingJson && json !== undefined && <JsonViewer json={json} onClose={() => setViewingJson(false)} />}
      {viewingSnippet && snippet && <SnippetViewer snippet={snippet} onClose={() => setViewingSnippet(false)} />}
    </div>
  );
}

/**
 * A quoted message, as the phones' ChatQuote: a rounded inset, a slim bar in the sender's colour (yours in the accent),
 * who, then two lines of what it says after its kind's mark, and its small picture for a photo or video. On your own
 * solid bubble only white reads, so the bar, name and words all go white on a deeper inset there.
 */
function Quote({
  reply,
  quoted,
  nameOf,
  solid,
  media,
  onTap,
}: {
  reply: NonNullable<Message["replyTo"]>;
  /** What it quotes, when it's here: its mark and picture. */
  quoted?: { icon?: ReactNode; thumb?: ReactNode; self: boolean };
  nameOf: (id: string | undefined, fallback: string) => string;
  solid: boolean;
  media: boolean;
  onTap: () => void;
}) {
  const tint = solid ? "currentColor" : quoted?.self ? "var(--chip-on-ink)" : colourFor(reply.senderId ?? reply.senderName);
  return (
    <div className={media ? "px-1.5 pt-1" : ""}>
      <button
        onClick={onTap}
        style={{ "--quote": tint } as React.CSSProperties}
        className={`mb-1.5 flex w-full items-stretch py-[7px] pl-2 pr-1.5 text-left sq-14 ${
          solid ? "bg-black/18" : "bg-[color-mix(in_srgb,var(--quote)_8%,transparent)] dark:bg-[color-mix(in_srgb,var(--quote)_12%,transparent)]"
        }`}
      >
        <span aria-hidden className="pill w-[3px] shrink-0 bg-(--quote)" />
        <span className="ml-2 min-w-0 flex-1 self-center">
          <span className="m3 block truncate text-[13px] font-semibold text-(--quote)">{quoted?.self ? "You" : nameOf(reply.senderId, reply.senderName)}</span>
          <span className={`mt-px flex items-center tracking-[0.5px] ${solid ? "text-current/90" : "text-foreground/80"}`}>
            {quoted?.icon && <span className="mr-1 shrink-0 self-start pt-0.5">{quoted.icon}</span>}
            <span className="line-clamp-2 text-[13.5px] leading-[18px]">{reply.preview}</span>
          </span>
        </span>
        {quoted?.thumb && <span className="ml-2 shrink-0 self-center">{quoted.thumb}</span>}
      </button>
    </div>
  );
}

/** What saving an attachment saves, as the phones name it. */
function saveLabel(a: Attachment): string {
  const kind = previewKind(a);
  return kind === "image" ? "Save photo" : kind === "video" ? "Save video" : kind === "audio" ? "Save audio" : a.folder ? "Save folder" : "Save file";
}

/** WhatsApp's "not sent" mark, as on the phones: a red disc with a white "!". */
function AlertDot() {
  return (
    <svg width={22} height={22} viewBox="0 0 20 20" aria-hidden className="text-danger">
      <circle cx="10" cy="10" r="10" fill="currentColor" />
      <path d="M10 5.5V11M10 14.4v.1" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" />
    </svg>
  );
}

const QUICK_ACTION =
  "mx-1.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-panel/90 text-muted hover:text-foreground";

/**
 * Copy and Save, always beside the bubble; the press-and-hold sheet has every action. While your photo
 * or video uploads, how far it has got stands where Save will be.
 */
function QuickActions({
  text,
  picture,
  save,
  upload,
  onCopied,
  onCopyChoice,
}: {
  text?: string;
  picture?: string;
  /** `keep`, for a file streamed here: saving keeps a copy here rather than downloading it. */
  save?: { url: string; name: string; label: string; keep?: () => void };
  upload?: { size: number; progress?: Progress };
  onCopied?: () => void;
  onCopyChoice?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copies, setCopies] = useState(false);
  const [choosing, setChoosing] = useState(false);
  useEffect(() => {
    canCopyPictures().then(setCopies);
  }, []);
  const saveLink = useRef<HTMLAnchorElement>(null);
  if (!text && !save && !upload) return null;
  // A picture copies like words do, where the browser allows it: only over localhost or https, never plain LAN http.
  const copiesPicture = !!picture && copies;
  const copyWords = () => {
    if (!text || !copyText(text)) return;
    onCopied?.();
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="quick-actions flex shrink-0">
      {save && <a ref={saveLink} href={save.url} download={save.name} className="hidden" tabIndex={-1} aria-hidden />}
      {/* As on the phones, one button beside the bubble: save for what came with it (with a quick choice when it can be
          copied too), else copy for words. */}
      {save && (text || copiesPicture) ? (
        <button onClick={() => setChoosing(true)} aria-label="Save or copy" title="Save or copy" className={QUICK_ACTION}>
          <SaveIcon size={17} />
        </button>
      ) : save ? (
        <button onClick={() => (save.keep ? save.keep() : saveLink.current?.click())} aria-label={save.label} title={save.label} className={QUICK_ACTION}>
          <SaveIcon size={17} />
        </button>
      ) : text ? (
        <button
          onClick={() => (onCopyChoice ? onCopyChoice() : copyWords())}
          aria-label={copied ? "Copied" : onCopyChoice ? "Copy or save" : "Copy message"}
          title={copied ? "Copied" : "Copy"}
          className={QUICK_ACTION}
        >
          {copied ? <TickIcon /> : <CopyIcon size={17} />}
        </button>
      ) : null}
      {choosing && save && (
        <BottomSheet label="Save or copy" onClose={() => setChoosing(false)}>
          <button
            onClick={() => {
              setChoosing(false);
              if (save.keep) save.keep();
              else saveLink.current?.click();
            }}
            className={SHEET_ROW}
          >
            <SaveIcon size={22} />
            <span className="m3 ml-4 text-[15px]">{save.label}</span>
          </button>
          {copiesPicture && (
            <button
              onClick={() => {
                setChoosing(false);
                // The fetch and re-encode stay inside the click: a browser only accepts a copy the person just asked for.
                void copyPicture(picture!).then((ok) => ok && onCopied?.());
              }}
              className={SHEET_ROW}
            >
              <CopyIcon size={22} />
              <span className="m3 ml-4 text-[15px]">Copy picture</span>
            </button>
          )}
          {text && (
            <button
              onClick={() => {
                setChoosing(false);
                copyWords();
              }}
              className={SHEET_ROW}
            >
              <CopyIcon size={22} />
              <span className="m3 ml-4 text-[15px]">Copy text</span>
            </button>
          )}
        </BottomSheet>
      )}
      {upload && <UploadRing {...upload} />}
    </div>
  );
}

/** A row in the phones' sheets: an icon and words, 15, padded 24 by 14. */
const SHEET_ROW = "flex w-full items-center px-6 py-3.5 text-left text-foreground transition-colors hover:bg-hover";

/** How much of an upload the host has, as a ring with the percentage inside. */
function UploadRing({ size, progress, label = "Uploading" }: { size: number; progress?: Progress; label?: string }) {
  const fraction = size > 0 ? Math.min(1, (progress?.bytesReceived ?? 0) / size) : 0;
  const percent = Math.floor(fraction * 100);
  const r = 17;
  const around = 2 * Math.PI * r;
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      title={percent >= 100 ? "Verifying…" : `${percent}%`}
      className="relative flex size-10 items-center justify-center rounded-full bg-panel/90 text-foreground"
    >
      <svg viewBox="0 0 40 40" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="20" cy="20" r={r} fill="none" strokeWidth="3" className="stroke-current opacity-15" />
        <circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={around}
          strokeDashoffset={around * (1 - fraction)}
          className="stroke-accent transition-[stroke-dashoffset] duration-300"
        />
      </svg>
      <span className="text-[10px] font-semibold tabular-nums">{percent}%</span>
    </span>
  );
}

/** Time, and on your own messages WhatsApp's status: clock while sending (its hand turning while it uploads), a tick once the host has it. */
function Meta({
  at,
  own,
  status,
  receipt,
  pinned = false,
  bare = false,
  edited = false,
  left,
  waiting = false,
}: {
  at: number;
  /** Your own Lounge message said away from its Wi-Fi: a clock until it goes, as on the phones. */
  waiting?: boolean;
  /** Said first: "21 days left" in Deleted for me. */
  left?: string;
  /** Its sender changed what it says: "Edited" goes before the time, as on WhatsApp. */
  edited?: boolean;
  own: boolean;
  status?: Attachment["status"];
  receipt?: Receipt;
  pinned?: boolean;
  /** Emoji alone, on the wall: faded like theirs, whoever sent them. */
  bare?: boolean;
}) {
  // Faded on theirs; full on your own solid bubble, where anything fainter drops under 4.5:1. Blue ticks are never faded.
  const faded = own && !bare ? "" : "opacity-60";
  // As the phones' BubbleMeta: pinned, then one stamp ("21 days left · Edited 5:20 PM"), then the ticks, 3 apart; 11
  // on a 24 line. Their ticks are 15 wide.
  const ticks = (d: string, box: string) => (
    <svg width={15} height={(15 * Number(box.split(" ")[3])) / Number(box.split(" ")[2])} viewBox={box} aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  return (
    <span className="m3 inline-flex h-6 items-center whitespace-nowrap text-[11px]">
      {pinned && (
        <span aria-label="Pinned" title="Pinned" className={`mr-[3px] ${faded}`}>
          <PinIcon size={12} />
        </span>
      )}
      <time className={faded}>
        {left && `${left} · `}
        {edited && "Edited "}
        {formatTime(at)}
      </time>
      {own &&
        (status === "uploading" || waiting ? (
          <span aria-label={waiting ? "Waiting to send" : "Sending"} title={waiting ? "Waiting to send" : undefined} className={`ml-[3px] ${faded}`}>
            {waiting ? <ClockIcon size={15} /> : <TurningClockIcon size={15} />}
          </span>
        ) : status === "failed" ? null : receipt === "read" ? (
          // On your own solid bubble #53bdeb would vanish in light: the pale sky there, as on the phones.
          <span aria-label="Read" className={`ml-[3px] ${bare ? "text-[#53bdeb]" : "text-[#b5eaff] dark:text-[#53bdeb]"}`}>
            {ticks("m1.5 5.5 3.5 3.5 7-7.5M7.8 8.2l.8.8 7-7.5", "0 0 18 11")}
          </span>
        ) : receipt ? (
          <span aria-label={receipt === "delivered" ? "Delivered" : "Sent"} className={`ml-[3px] ${faded}`}>
            {receipt === "delivered" ? ticks("m1.5 5.5 3.5 3.5 7-7.5M7.8 8.2l.8.8 7-7.5", "0 0 18 11") : ticks("m1.5 5.5 3.5 3.5 7-7.5", "0 0 16 11")}
          </span>
        ) : null)}
    </span>
  );
}

/** A file's type as its card shows it: "pdf", "docx", or "file" when the name doesn't say. */
/** What a Wi-Fi Lounge file's card says of it: where it is for others, or how long it's offered for its sender. */
function loungeStatus(a: Attachment, own: boolean, senderName: string, ended: boolean): string | undefined {
  if (!a.expiresAt && !a.stopped && a.status !== "remote") return undefined;
  if (own) return a.stopped ? "removed for everyone" : ended ? "no longer offered" : a.expiresAt ? `shared until ${formatUntil(a.expiresAt)}` : undefined;
  if (a.status === "ready" || a.status === "uploading") return undefined;
  if (a.stopped) return "no longer shared";
  if (ended) return "expired";
  // As the phones: who has it while they're here, offline while they're away, or waiting for them to come back.
  if (a.status === "remote") return a.wanted ? "waiting" : a.evicted ? "removed to save space" : a.away ? "offline" : senderName;
  return undefined;
}

/** "5:30 PM" today, "Tue 5:30 PM" this week, else the date. */
export function formatUntil(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = (new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000;
  if (days === 0) return time;
  if (days === 1) return `tomorrow ${time}`;
  if (days > 1 && days < 7) return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

export function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && name.length - dot <= 5 ? name.slice(dot + 1) : "file";
}

/**
 * A file type's colour, as on the Android app, with the ink its label reads in on it: white where white reaches
 * 4.5:1, black where it doesn't (PDFs, audio, video, documents and tables).
 */
export function typeColour(ext: string): [page: string, ink: string] {
  if (ext === "PDF") return ["#e5484d", "#000"];
  if (["MP3", "WAV", "M4A", "AAC", "FLAC", "OGG"].includes(ext)) return ["#e76f51", "#000"];
  if (["ZIP", "RAR", "7Z"].includes(ext)) return ["#8e4ec6", "#fff"];
  if (["DMG", "EXE", "APK"].includes(ext)) return ["#3e63dd", "#fff"];
  if (["MOV", "MP4"].includes(ext)) return ["#d6409f", "#000"];
  if (["DOC", "DOCX", "TXT"].includes(ext)) return ["#0090ff", "#000"];
  if (["XLS", "XLSX", "CSV"].includes(ext)) return ["#29a383", "#000"];
  return ["#64748b", "#fff"];
}

/** A zip, wherever one shows: a folder zipped shut, the drawing the phones use too (zip_folder.xml). */
export function ZipIcon({ className }: { className: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- AirVite's own drawing, served with the app
  return <img src="/zip-folder.svg" alt="" draggable={false} className={`${className} shrink-0`} />;
}

/** A file's type as a page, as on the Android app: its colour, a folded corner, and its extension along the foot; a zip, its folder. */
export function DocPage({ name, onOwnBubble = false, className = "h-[50px] w-10" }: { name: string; onOwnBubble?: boolean; className?: string }) {
  const ext = extension(name).toUpperCase().slice(0, 4);
  if (ext === "ZIP") {
    return (
      <span className={`${className} flex shrink-0 items-center justify-center`} aria-hidden>
        <ZipIcon className="aspect-square w-full" />
      </span>
    );
  }
  // On your own solid bubble a type colour can match it and vanish, so the page goes white there, as on the phones.
  const [page, ink] = onOwnBubble ? ["#fff", "var(--bubble-out)"] : typeColour(ext);
  return (
    <svg viewBox="0 0 40 50" className={`${className} shrink-0`} aria-hidden>
      <path d="M7 0H26.4L40 13.6V43Q40 50 33 50H7Q0 50 0 43V7Q0 0 7 0Z" fill={page} />
      <path d="M26.4 0V10.8Q26.4 13.6 29.2 13.6H40Z" fill="#000" opacity=".22" />
      <text x="20" y="44" textAnchor="middle" fontSize={ext.length > 3 ? 9 : 10} fontWeight="700" letterSpacing=".3" fill={ink}>
        {ext}
      </text>
    </svg>
  );
}

/**
 * A stopped stream's picture, as on the phones: softly blurred, still in its place, kept inside its corners; the blur
 * eases in and out as it's stopped and shared again, rather than snapping.
 */
/** A GIF, or a WebP that may be an animated sticker: one that would play on in its picture. */
export const movingName = (a: { mimeType: string }) => a.mimeType === "image/gif" || a.mimeType === "image/webp";

export const streamBlur = (stopped: boolean) =>
  `overflow-hidden rounded-(--media-radius) [&_img]:transition-[filter,opacity] [&_video]:transition-[filter,opacity] [&_img]:duration-300 [&_video]:duration-300 motion-reduce:[&_img]:transition-none motion-reduce:[&_video]:transition-none ${stopped ? "[&_img]:blur-[6px] [&_video]:blur-[6px]" : ""}`;

/** A stopped stream's file or song tile, as the phones' stoppedBlur on it: the whole tile softly blurred, eased in and out. */
export const stoppedTileBlur = (stopped: boolean) => `transition-[filter] duration-300 motion-reduce:transition-none ${stopped ? "blur-[6px]" : ""}`;

/**
 * Under a file streamed between paired devices, as on the phones: where it's read from, and what can be done. Your
 * own: streaming from this laptop (Stop sharing), stopped (Share again), or saved by them. One streamed to you:
 * streamed from its sender (Save copy, which keeps it here), offline while they're away, or stopped by them.
 */
function StreamStrip({ messages, own, media, act, allow }: { messages: Message[]; own: boolean; media: boolean; act: (what: "stop" | "share") => Promise<void>; allow: () => boolean }) {
  const [busy, setBusy] = useState(false);
  const files = messages.map((m) => m.attachment!);
  const run = (what: "stop" | "share") => {
    if (!allow() || busy) return;
    setBusy(true);
    void act(what).finally(() => setBusy(false));
  };
  // As the phones word it (streamLabel): "Stream", or how many of an album stream, then stopped, how many stopped, or
  // offline while none of theirs can be played from them. Theirs only over a picture; one saved here says nothing.
  if (!own && (!media || files.every((f) => f.status === "ready"))) return null;
  const streamed = files.filter((f) => f.streamed || f.status === "live");
  const n = streamed.length || files.length;
  const halted = streamed.filter((f) => f.stopped).length;
  const stopped = halted === n;
  const offline = !stopped && halted === 0 && !own && streamed.every((f) => f.status === "offline");
  const line =
    (n === files.length ? "Stream" : `${n.toLocaleString()} of ${files.length.toLocaleString()} stream`) +
    (stopped ? " · stopped" : halted > 0 ? ` · ${halted} stopped` : offline ? " · offline" : "");
  // Its icon says the state at a glance: green streaming, grey offline, red stopped by its sender. On your own solid
  // bubble the tokens vanish (under 2:1), so pale tints there, 3:1 or more on every accent, as the read ticks do.
  const tone = stopped ? (own ? "text-[#fca5a5]" : "text-danger") : offline ? "text-muted" : own ? "text-[#86efac]" : "text-online";
  const action = own ? (stopped ? (["share", "Share again"] as const) : (["stop", "Stop sharing"] as const)) : undefined;
  return (
    // At the top of its bubble, in the bubble's own ink so it reads on either, as on the phones.
    <div className={`m3 flex items-center gap-2 text-[13px] font-semibold ${media ? "px-2 pb-1.5 pt-1" : "pb-2"}`}>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className={`flex ${tone}`}>
          <StreamIcon size={16} />
        </span>
        {/* Too long to fit beside its button: it scrolls, so all of it can be read, as on the phones. */}
        <Marquee className="min-w-0 flex-1">{line}</Marquee>
      </span>
      {action && (
        <button
          onClick={() => run(action[0])}
          disabled={busy}
          className="shrink-0 rounded-full bg-current/14 px-2.5 py-1 disabled:opacity-60"
        >
          {action[1]}
        </button>
      )}
    </div>
  );
}

/** Someone's Lounge photo or video being fetched here: its ring over the picture, as the phones. */
function Fetching({ size, progress }: { size: number; progress?: Progress }) {
  return (
    <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <UploadRing size={size} progress={progress} label="Arriving" />
    </span>
  );
}

/** A photo or video still loading, as the phones: a light sweeping over the field colour, a small picture icon in the middle. */
function PictureLoading() {
  return (
    <span aria-hidden className="picture-loading pointer-events-none absolute inset-0 flex items-center justify-center rounded-(--media-radius)">
      <span className="relative">
        <ImageIcon size={28} />
      </span>
    </span>
  );
}
