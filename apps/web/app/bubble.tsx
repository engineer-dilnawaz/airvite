"use client";

import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { GROUP_CHAT_ID, isAvailable, previewKind, type Attachment, type Message } from "@landrop/protocol";
import type { Progress } from "./landrop";
// Live files used to twinkle; kept for a special case later.
// import { SparkleField } from "./sparkle-field";
import type { Receipt } from "./receipts";
import { VoicePlayer, formatClock } from "./voice";
import { JsonViewer, parseJson } from "./json-viewer";
import { detectSnippet } from "./snippets";
import { SnippetViewer } from "./snippet-viewer";
import { StreamInfo } from "./stream-info";
import { AlbumTiles, useSeen, type AlbumTileData } from "./album";
import { onSenderNow, readFromSender } from "./lounge";
import { canCopyPictures, copyPicture } from "./copy-picture";
import { Mentions } from "./mentions";
import {
  AlertIcon,
  ChevronIcon,
  ClockIcon,
  CopyIcon,
  FolderIcon,
  DoubleTickIcon,
  PlayIcon,
  ReplyIcon,
  MenuIcon,
  SaveIcon,
  StreamIcon,
  PinIcon,
  TickIcon,
  UploadProgress,
  colourFor,
  copyText,
  emojiOnlyCount,
  formatBytes,
  formatTime,
  linkify,
  truncateLongText,
} from "./ui";

export const TIME_GAP_MS = 15 * 60 * 1000;
export const LONG_PRESS_MS = 450;
const SWIPE_TRIGGER_PX = 56;
const SWIPE_MAX_PX = 72;
/** Small labels over a photo or video: "GIF", a video's length. */
const BADGE = "pointer-events-none absolute rounded-full bg-black/50 px-1.5 py-px text-[11px] font-medium text-white";

const VideoIcon = () => (
  <svg width={12} height={12} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M3 7a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm14 3.2 4-2.7v9l-4-2.7Z" />
  </svg>
);

/** A message's words, with links, and in a group or the Lounge @names to tap, unless the press was a long press or swipe. */
function MessageWords({ text, own, biggerEmoji, allow }: { text: string; own: boolean; biggerEmoji: boolean; allow: () => boolean }) {
  const mentions = useContext(Mentions);
  return linkify(text, own, biggerEmoji, mentions && { ...mentions, onTap: (who) => allow() && mentions.onTap(who) });
}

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
  progress,
  downloadUrl,
  previewUrl,
  localPreview,
  onReply,
  onLongPress,
  onQuoteTap,
  onOpenMedia,
  onOpenFolder,
  onOpenFile,
  onShareAgain,
  onWant,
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
}: {
  /** An album's first message; its reply quote and sender show, and swiping replies to it. */
  message: Message;
  nameOf: (id: string | undefined, fallback: string) => string;
  own: boolean;
  /** Group chats name the sender at the top of their run of messages, like WhatsApp. */
  showSender: boolean;
  progress?: Progress;
  downloadUrl: string;
  previewUrl: string;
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
  /** Others' messages: their picture beside the first of a run, or the space it takes. */
  avatar?: ReactNode;
  /** Your own messages' ticks. */
  receipt?: Receipt;
  /** This is the chat's pinned message: a pin shows beside its time. */
  pinned?: boolean;
  /** Photos and videos sent together: drawn as tiles, with the last one's time and ticks. */
  album?: { tiles: AlbumTileData[]; onOpen: (id: string) => void };
  /** Messages deleted for everyone together (an album), drawn as this one deleted line. */
  deletedCount?: number;
  /** Only to look at (Deleted for me): no swipe, no ⌄ actions, no Copy or Save beside it. */
  browse?: boolean;
  /** Said before its time: how long Deleted for me keeps it ("21 days left"). */
  left?: string;
}) {
  const a = album ? undefined : message.attachment;
  const senderName = nameOf(message.senderId, message.senderName);
  const [dx, setDx] = useState(0);
  const gesture = useRef<Gesture | null>(null);
  /** Set when the last press was a long press or swipe, so its trailing click doesn't also open the photo. */
  const gestureConsumedClick = useRef(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [videoLength, setVideoLength] = useState<number>();
  const [expanded, setExpanded] = useState(false);
  /** A message that is JSON gets a button that opens it full screen, formatted. */
  const json = useMemo(() => (message.text ? parseJson(message.text) : undefined), [message.text]);
  const [viewingJson, setViewingJson] = useState(false);
  /** A curl command, code or Markdown gets the same kind of button. */
  const snippet = useMemo(() => (json === undefined && message.text ? detectSnippet(message.text) : undefined), [json, message.text]);
  const [viewingSnippet, setViewingSnippet] = useState(false);
  /** Marks a live file; pressing it says what streamed means. */
  const streamButton = (onMedia: boolean) =>
    a && <StreamInfo name={a.name} own={own} senderName={senderName} look={onMedia ? "media" : "row"} allow={() => !gestureConsumedClick.current} />;
  const hasViewer = json !== undefined || snippet !== undefined;
  const longText = message.text ? truncateLongText(message.text) : undefined;
  const shortText = expanded ? undefined : longText;
  /** Like WhatsApp, a message of just one to three emoji shows them big; more emoji a step up from text. */
  const emojis = message.text ? emojiOnlyCount(message.text) : 0;
  const emojiSize = emojis === 0 ? "" : (["text-[48px] leading-[58px]", "text-[40px] leading-[50px]", "text-[34px] leading-[44px]"][emojis - 1] ?? "text-[24px] leading-8");
  // Previews only once the host has verified the bytes (or live from the sender), or straight away from
  // the sender's own copy; formats this browser can't show fall back to the file card.
  const uploading = a?.status === "uploading" && !!localPreview;
  // A Wi-Fi Lounge file: where it is, or that it's no longer offered.
  const ended = !!a && (!!a.stopped || (!!a.expiresAt && a.expiresAt <= Date.now()));
  const lounge = a && loungeStatus(a, own, senderName, ended);
  // Someone's Lounge photo or video still on their device: shown read from there, once it comes near the screen. If it
  // can't be (they went away), its card with its small preview and Download.
  const fromSender = !album && readFromSender(message);
  const [near, seen] = useSeen(fromSender);
  // Someone's Lounge PDF or text file still on their device: View reads it from there in the app's reader, kept nowhere.
  const viewable = !album && !!onOpenFile && onSenderNow(message);
  const preview = a && (isAvailable(a) || uploading || fromSender) && !previewFailed ? previewKind(a) : undefined;
  const mediaUrl = localPreview ?? previewUrl;
  // Someone else's photo or video on its way (a Lounge one keeps its own card): its sender's small preview, then the picture.
  const arriving = !!a && !!a.thumb && !preview && message.chatId !== GROUP_CHAT_ID && (a.status === "uploading" || a.status === "offline");
  /** Photos and videos fill the bubble; voice messages sit inside it like text. */
  const media = !!album || preview === "image" || preview === "video" || arriving;
  const meta = <Meta at={message.createdAt} own={own} status={a?.status} receipt={receipt} pinned={pinned} edited={!!message.editedAt} left={left} />;
  /** A picture with no words in Deleted for me: its days left and time go under it, never over a video's length. */
  const metaBelow = !!left && media && !message.text;

  // Swipe right to reply; swipe left, or press and hold, for the actions. Vertical drags stay with the page scroll.
  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const g: Gesture = { x: e.clientX, y: e.clientY, swiping: false, longPressed: false, dx: 0 };
      g.timer = setTimeout(() => {
        g.longPressed = true;
        navigator.vibrate?.(10);
        onLongPress();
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
      if (!gesture.current?.longPressed) onLongPress();
    },
  };

  // Someone's Wi-Fi Lounge file they removed for everyone (stopped sharing) before it was fetched here: no name or
  // preview of what can no longer be had. One already fetched stays as it is.
  const loungeRemoved = !own && !!a?.stopped && a.status !== "ready" && !a.streamed;
  // Removed for everyone, or its file removed by the host to free up space: only that it was there stays, with
  // nothing to reply to, copy or open.
  if (message.deleted || message.removed || loungeRemoved) {
    return (
      <div id={`message-${message.id}`} className={`relative flex items-center gap-2 ${own ? "flex-row-reverse justify-start" : "justify-start"}`}>
        {avatar && <span className="shrink-0 self-start">{avatar}</span>}
        <div
          data-bubble
          className={`flex max-w-[85%] flex-wrap items-end gap-x-2 rounded-(--bubble-radius) px-3 pb-2 pt-2 text-(length:--chat-text) leading-(--chat-leading) md:max-w-[65%] ${
            own ? "bg-bubble-out text-bubble-out-ink" : "bg-bubble-in text-foreground"
          }`}
        >
          <span className="italic">
            {message.removed
              ? removedText(message.removed, nameOf(message.removed.by, "the host"))
              : loungeRemoved
                ? "Removed"
                : deletedCount > 1
                ? own
                  ? `You deleted ${deletedCount} messages`
                  : `${deletedCount} messages were deleted`
                : own
                ? "You deleted this message"
                : "This message was deleted"}
          </span>
          <span className="ml-auto">
            <Meta at={message.createdAt} own={false} left={left} />
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      id={`message-${message.id}`}
      className={`relative flex items-center gap-2 ${own ? "flex-row-reverse justify-start" : "justify-start"}`}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute left-0 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-bar text-muted"
        style={{ opacity: Math.max(0, dx) / SWIPE_TRIGGER_PX, transform: `translateY(-50%) scale(${dx >= SWIPE_TRIGGER_PX ? 1.15 : 1})` }}
      >
        <ReplyIcon size={18} />
      </span>
      {/* Swiping left shows the actions, like press and hold. */}
      <span
        aria-hidden
        className="pointer-events-none absolute right-0 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-bar text-muted"
        style={{ opacity: Math.max(0, -dx) / SWIPE_TRIGGER_PX, transform: `translateY(-50%) scale(${dx <= -SWIPE_TRIGGER_PX ? 1.15 : 1})` }}
      >
        <MenuIcon size={18} />
      </span>
      {avatar && <span className="shrink-0 self-start">{avatar}</span>}
      <div
        {...handlers}
        data-bubble
        aria-label={own ? undefined : `${senderName}:`}
        style={{ transform: dx ? `translateX(${dx}px)` : undefined }}
        // "isolate" lets a live file's sparkles (see SparkleField below) sit between the bubble colour and its content.
        className={`group relative isolate min-w-0 max-w-[85%] touch-pan-y touch-pinch-zoom rounded-(--bubble-radius) text-(length:--chat-text) leading-(--chat-leading) select-none [-webkit-touch-callout:none] [-webkit-user-select:none] md:max-w-[65%] ${
          dx ? "" : "transition-transform"
        } ${own ? "bg-bubble-out text-bubble-out-ink" : "bg-bubble-in text-foreground"} ${
          // Media fills the bubble with a thin frame. With sparkles, live media took a wider one ("p-2") so they showed.
          media ? "p-[3px]" : "px-3 pb-2 pt-2"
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
          <p className={`text-[13px] font-medium ${media ? "px-1.5 pb-1 pt-0.5" : "pb-0.5"}`} style={{ color: colourFor(message.senderId ?? senderName) }}>
            {senderName}
          </p>
        )}
        {message.replyTo && (
          <button
            onClick={() => onQuoteTap(message.replyTo!.id)}
            className="relative mb-1 block w-full overflow-hidden rounded-md bg-black/5 py-1.5 pl-3 pr-2 text-left text-[13px] leading-[17px] dark:bg-black/20"
          >
            {/* The quoted sender's colour as a bar down the left. */}
            <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: colourFor(message.replyTo.senderId ?? message.replyTo.senderName) }} />
            <span className="block font-medium" style={{ color: colourFor(message.replyTo.senderId ?? message.replyTo.senderName) }}>
              {nameOf(message.replyTo.senderId, message.replyTo.senderName)}
            </span>
            <span className="line-clamp-2 opacity-70">{message.replyTo.preview}</span>
          </button>
        )}
        {album && <AlbumBody tiles={album.tiles} own={own} receipt={receipt} pinned={pinned} captioned={!!message.text || metaBelow} left={left} onOpen={(id) => !gestureConsumedClick.current && album.onOpen(id)} />}
        {message.text && (
          // WhatsApp-style time: floated into the last line when it fits, otherwise wrapped onto its own line.
          // Under a photo the bubble's edge is only the frame's 3px, so a caption holds its time inside it (flow-root,
          // no overhang) with a little room below, rather than letting it sit on the edge.
          <p className={`whitespace-pre-wrap wrap-break-word ${media ? "flow-root px-1.5 pb-1 pt-1" : ""} ${emojiSize}`}>
            <MessageWords text={shortText ?? message.text} own={own} biggerEmoji={emojis === 0} allow={() => !gestureConsumedClick.current} />
            {longText !== undefined && (
              <>
                {expanded ? " " : "… "}
                <button onClick={() => setExpanded(!expanded)} className="font-medium text-[#02679f] dark:text-[#9ddcf8]">
                  {expanded ? "Read less" : "Read more"}
                </button>
              </>
            )}
            {/* With a JSON button below, the time goes under that instead. */}
            {!hasViewer && <span className={`float-right ml-2.5 mt-2 ${media ? "" : "-mb-1.5"}`}>{meta}</span>}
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
        {a && preview === "image" && (
          <div ref={near} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element -- served by the LAN host, not optimisable by Next */}
            <img
              src={seen ? mediaUrl : undefined}
              alt={a.name}
              loading="lazy"
              draggable={false}
              onError={() => setPreviewFailed(true)}
              onClick={() => !gestureConsumedClick.current && onOpenMedia()}
              // Its sender's small preview behind it until the sharp one is read from them.
              style={fromSender && a.thumb ? { backgroundImage: `url("${a.thumb}")`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}
              className="block max-h-80 min-h-24 min-w-40 max-w-full cursor-zoom-in rounded-(--media-radius) bg-black/10 object-cover md:max-w-[330px]"
            />
            {/* GIFs already loop in the bubble; the badge says why it's moving. */}
            {a.mimeType === "image/gif" && <span className={`${BADGE} ${a.status === "live" ? "left-11" : "left-2"} top-2`}>GIF</span>}
            {a.status === "live" && streamButton(true)}
            {!message.text && !metaBelow && (
              <span className="pointer-events-none absolute inset-x-0 bottom-0 flex h-9 items-end justify-end rounded-b-(--media-radius) bg-linear-to-b from-transparent to-black/45 px-2 pb-1 text-white">
                <Meta at={message.createdAt} own={own} status={a.status} receipt={receipt} pinned={pinned} onMedia left={left} />
              </span>
            )}
          </div>
        )}
        {a && preview === "video" && (
          // Relative, so a live video's stream button sits over it without nesting inside the play button.
          <div ref={near} className="relative">
            <button
              onClick={() => !gestureConsumedClick.current && onOpenMedia()}
              aria-label={`Play ${a.name}`}
              className="relative block min-h-24 min-w-40 max-w-full overflow-hidden rounded-(--media-radius) bg-black md:max-w-[330px]"
            >
              {/* A still frame; it plays full screen. "#t=0.1" makes iOS Safari show that frame instead of a blank box. */}
              <video
                src={seen ? `${mediaUrl}#t=0.1` : undefined}
                poster={fromSender ? a.thumb : undefined}
                muted
                playsInline
                preload="metadata"
                onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setVideoLength(e.currentTarget.duration)}
                onError={() => setPreviewFailed(true)}
                className="pointer-events-none block max-h-80 max-w-full"
              />
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="flex size-14 items-center justify-center rounded-full bg-black/45 pl-1 text-white backdrop-blur-sm">
                  <PlayIcon size={30} />
                </span>
              </span>

              {videoLength !== undefined && (
                <span className={`${BADGE} bottom-1.5 left-2 flex items-center gap-1`}>
                  <VideoIcon />
                  {formatClock(videoLength)}
                </span>
              )}
              {!message.text && !metaBelow && (
                <span className="pointer-events-none absolute bottom-0 right-0 flex h-9 items-end px-2 pb-1 text-white">
                  <Meta at={message.createdAt} own={own} status={a.status} receipt={receipt} pinned={pinned} onMedia left={left} />
                </span>
              )}
            </button>
            {a.status === "live" && streamButton(true)}
          </div>
        )}
        {a && preview && fromSender && (onWant || a.status === "uploading") && (
          // Seen from where it is: Download keeps a copy on this computer, as before.
          <div className="flex flex-col px-1.5 pt-1">
            {a.status === "uploading" && <UploadProgress size={a.size} progress={progress} />}
            {onWant && (
              <button
                onClick={() => !gestureConsumedClick.current && onWant()}
                className="rounded-md py-1.5 text-[14px] font-medium text-[#02679f] hover:bg-black/5 dark:text-[#9ddcf8] dark:hover:bg-black/20"
              >
                Download
              </button>
            )}
          </div>
        )}
        {a && preview === "audio" && (
          <div className={message.text ? "mb-1" : ""}>
            <div className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                <VoicePlayer id={message.id} src={previewUrl} size={a.size} own={own} onError={() => setPreviewFailed(true)} />
              </div>
              {a.status === "live" && streamButton(false)}
            </div>
            {!message.text && <div className="-mt-4 flex justify-end">{meta}</div>}
          </div>
        )}
        {a && arriving && (
          // The picture's own shape at the width it will have, so nothing moves when it lands.
          <div className="relative w-[330px] max-w-full">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL that came with the message */}
            <img src={a.thumb} alt={a.name} draggable={false} className="block max-h-80 min-h-24 w-full rounded-(--media-radius) bg-black/10 object-cover" />
            <span className="absolute inset-0 flex items-center justify-center">
              {a.status === "offline" ? (
                <span className="rounded-full bg-black/55 px-2.5 py-1 text-[12px] font-medium text-white">
                  {a.streamed ? (a.stopped ? "Stopped sharing" : "Offline") : `Comes when ${senderName} is back`}
                </span>
              ) : (
                <UploadRing size={a.size} progress={progress} label="Arriving" />
              )}
            </span>
            {a.mimeType.startsWith("video/") && <span className={`${BADGE} left-2 top-2`}>Video</span>}
            {!message.text && !metaBelow && (
              <span className="pointer-events-none absolute inset-x-0 bottom-0 flex h-9 items-end justify-end rounded-b-(--media-radius) bg-linear-to-b from-transparent to-black/45 px-2 pb-1 text-white">
                <Meta at={message.createdAt} own={own} status={a.status} receipt={receipt} pinned={pinned} onMedia left={left} />
              </span>
            )}
          </div>
        )}
        {a && !preview && !arriving && (
          <div
            // Its own comfortable width, but never wider than the bubble: a narrow chat column shrinks it.
            className={`flex w-60 max-w-full flex-col gap-1 md:w-72 ${message.text ? "mb-1" : ""}`}
          >
            {/* A Lounge photo or video not fetched yet: its sender's small preview, so you know what it is first. */}
            {a.thumb && a.status !== "ready" && (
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
            <div className="-mx-1 flex items-center gap-2.5 rounded-md bg-black/5 p-2.5 dark:bg-black/20">
              {/* A PDF, text or code file opens in LANDrop's viewer when its card is pressed. */}
              <FileCardBody open={a.folder || !(isAvailable(a) || viewable) || !onOpenFile ? undefined : () => !gestureConsumedClick.current && onOpenFile()}>
              {a.folder ? (
                <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-[#ffbc38] text-white">
                  <FolderIcon size={24} />
                </span>
              ) : (
                <DocPage name={a.name} />
              )}
              <div className="min-w-0 flex-1">
                {/* Long names wrap at their words; only one with no break in it at all is cut anywhere. */}
                <p className="text-[15px] font-semibold leading-5 break-words [overflow-wrap:anywhere]">{a.folder ? a.name.replace(/\.zip$/, "") : a.name}</p>
                <p className="mt-0.5 text-[12px] opacity-65">
                  {a.folder ? `${a.folder.files.toLocaleString()} ${a.folder.files === 1 ? "file" : "files"} · ` : `${extension(a.name).toUpperCase().slice(0, 4)} · `}
                  {formatBytes(a.size)}
                  {a.status === "ready" && " · ✓ verified"}
                  {a.status === "failed" && " · didn't finish sending"}
                  {a.status === "live" && (own ? " · live from this device, keep AirVite open" : " · live while the sender is online")}
                  {a.status === "offline" && " · offline"}
                  {lounge && ` · ${lounge}`}
                </p>
              </div>
              </FileCardBody>
              {a.status === "live" && streamButton(false)}
            </div>
            {/* Folders open inside LANDrop, like a folder on the computer; the zip is the secondary way. */}
            {a.folder && isAvailable(a) && (
              <button
                onClick={() => !gestureConsumedClick.current && onOpenFolder()}
                className="-mx-1 rounded-md py-2 text-[14px] font-medium text-[#02679f] hover:bg-black/5 dark:text-[#9ddcf8] dark:hover:bg-black/20"
              >
                Open folder
              </button>
            )}
            {a.status === "uploading" && <UploadProgress size={a.size} progress={progress} />}
            {a.status === "remote" && a.wanted && (
              <p className="text-[13px] leading-[18px] opacity-75">It comes by itself as soon as {senderName} opens AirVite again.</p>
            )}
            {(viewable || (onWant && !ended)) && (
              <div className="-mx-1 flex">
                {viewable && (
                  <button
                    onClick={() => !gestureConsumedClick.current && onOpenFile?.()}
                    className="flex-1 rounded-md py-2 text-[14px] font-medium text-[#02679f] hover:bg-black/5 dark:text-[#9ddcf8] dark:hover:bg-black/20"
                  >
                    View
                  </button>
                )}
                {onWant && !ended && (
                  <button
                    onClick={() => !gestureConsumedClick.current && onWant()}
                    className="flex-1 rounded-md py-2 text-[14px] font-medium text-[#02679f] hover:bg-black/5 dark:text-[#9ddcf8] dark:hover:bg-black/20"
                  >
                    Download
                  </button>
                )}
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
                className="-mx-1 rounded-md py-2 text-[14px] font-medium text-[#02679f] hover:bg-black/5 dark:text-[#9ddcf8] dark:hover:bg-black/20"
              >
                Share again
              </button>
            )}
            {!message.text && <div className="flex justify-end pt-0.5">{meta}</div>}
          </div>
        )}
        {onStream && (album ? album.tiles.every((t) => t.message.attachment?.streamed) : a?.streamed) && (
          <StreamStrip messages={album ? album.tiles.map((t) => t.message) : [message]} progress={album ? album.tiles.map((t) => t.progress) : [progress]} own={own} senderName={senderName} act={onStream} allow={() => !gestureConsumedClick.current} />
        )}
        {metaBelow && <div className="flex justify-end px-1.5 pb-0.5 pt-1">{meta}</div>}
        {/* Live files used to twinkle; kept for a special case later.
        {a?.status === "live" && (
          <span className="absolute inset-0 -z-10 rounded-[inherit]">
            <SparkleField />
          </span>
        )} */}
      </div>
      {!browse && <QuickActions
        text={message.text}
        picture={a && isAvailable(a) && previewKind(a) === "image" ? downloadUrl : undefined}
        save={a && isAvailable(a) ? { url: downloadUrl, name: a.name } : undefined}
        upload={uploading && preview ? { size: a!.size, progress } : undefined}
        onCopied={onCopied}
        onCopyChoice={onCopyChoice}
      />}
      {/* Outside the bubble: React passes a portal's events up through its parents, and the bubble's would start a long press. */}
      {viewingJson && json !== undefined && <JsonViewer json={json} onClose={() => setViewingJson(false)} />}
      {viewingSnippet && snippet && <SnippetViewer snippet={snippet} onClose={() => setViewingSnippet(false)} />}
    </div>
  );
}

/** An album's tiles, with the time and ticks of its last item over the bottom corner. */
function AlbumBody({ tiles, own, receipt, pinned, captioned, onOpen, left }: { tiles: AlbumTileData[]; own: boolean; receipt?: Receipt; pinned: boolean; captioned: boolean; onOpen: (id: string) => void; left?: string }) {
  const last = tiles[tiles.length - 1]!.message;
  const statuses = tiles.map((t) => t.message.attachment!.status);
  // Still sending while any is; a failed one shows, like a single photo's.
  const status = statuses.includes("uploading") ? "uploading" : statuses.includes("failed") ? "failed" : last.attachment!.status;
  return (
    // As wide as its tiles and no wider: the time and ticks sit in the album's own bottom corner, not short of it.
    <div className="relative w-fit max-w-full">
      <AlbumTiles tiles={tiles} onOpen={onOpen} />
      {/* With a caption, the time and ticks go after its words instead. */}
      {!captioned && <span className="pointer-events-none absolute inset-x-0 bottom-0 flex h-9 items-end justify-end rounded-b-(--media-radius) bg-linear-to-b from-transparent to-black/45 px-2 pb-1 text-white">
        <Meta at={last.createdAt} own={own} status={status} receipt={receipt} pinned={pinned} onMedia left={left} />
      </span>}
    </div>
  );
}

const QUICK_ACTION =
  "flex size-8 items-center justify-center rounded-full bg-panel/90 text-muted hover:text-foreground";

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
  save?: { url: string; name: string };
  upload?: { size: number; progress?: Progress };
  onCopied?: () => void;
  onCopyChoice?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copiedPicture, setCopiedPicture] = useState(false);
  const [copies, setCopies] = useState(false);
  useEffect(() => {
    canCopyPictures().then(setCopies);
  }, []);
  if (!text && !save && !upload) return null;
  return (
    <div className="flex shrink-0 gap-1">
      {/* A picture copies like words do, where the browser allows it: only over localhost or https, never plain LAN http. */}
      {picture && copies && (
        <button
          onClick={() => {
            // The fetch and re-encode stay inside the click: a browser only accepts a copy the person just asked for.
            copyPicture(picture).then((ok) => {
              if (!ok) return;
              onCopied?.();
              setCopiedPicture(true);
              setTimeout(() => setCopiedPicture(false), 1500);
            });
          }}
          aria-label={copiedPicture ? "Copied" : "Copy picture"}
          title={copiedPicture ? "Copied" : "Copy picture"}
          className={QUICK_ACTION}
        >
          {copiedPicture ? <TickIcon /> : <CopyIcon />}
        </button>
      )}
      {text && (
        <button
          onClick={() => {
            if (onCopyChoice) return onCopyChoice();
            if (!copyText(text)) return;
            onCopied?.();
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          aria-label={copied ? "Copied" : "Copy message"}
          title={copied ? "Copied" : "Copy"}
          className={QUICK_ACTION}
        >
          {copied ? <TickIcon /> : <CopyIcon />}
        </button>
      )}
      {save && (
        <a
          href={save.url}
          download={save.name}
          aria-label={`Save ${save.name}`}
          title="Save"
          className={QUICK_ACTION}
        >
          <SaveIcon />
        </a>
      )}
      {upload && <UploadRing {...upload} />}
    </div>
  );
}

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
      title={percent >= 100 ? "Verifying…" : `${label}: ${percent}%`}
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

/** Time, and on your own messages WhatsApp's status: clock while sending, a tick once the host has it. */
function Meta({
  at,
  own,
  status,
  receipt,
  pinned = false,
  onMedia = false,
  edited = false,
  left,
}: {
  at: number;
  /** Said first: "21 days left" in Deleted for me. */
  left?: string;
  /** Its sender changed what it says: "Edited" goes before the time, as on WhatsApp. */
  edited?: boolean;
  own: boolean;
  status?: Attachment["status"];
  receipt?: Receipt;
  pinned?: boolean;
  onMedia?: boolean;
}) {
  // Faded on bubbles; full white over photos. Blue ticks are never faded.
  const faded = onMedia ? "" : "opacity-60";
  return (
    <span className="inline-flex items-center gap-1 text-[11px] leading-4">
      {pinned && (
        <span aria-label="Pinned" title="Pinned" className={faded}>
          <PinIcon size={12} />
        </span>
      )}
      {left && <span className={faded}>{left} ·</span>}
      {edited && <span className={faded}>Edited</span>}
      <time className={faded}>{formatTime(at)}</time>
      {own &&
        (status === "uploading" ? (
          <span aria-label="Sending" className={faded}>
            <ClockIcon />
          </span>
        ) : status === "failed" ? (
          <span aria-label="Didn't finish sending" className="text-danger">
            <AlertIcon />
          </span>
        ) : receipt === "read" ? (
          <span aria-label="Read" className="text-[#53bdeb]">
            <DoubleTickIcon />
          </span>
        ) : receipt ? (
          <span aria-label={receipt === "delivered" ? "Delivered" : "Sent"} className={faded}>
            {receipt === "delivered" ? <DoubleTickIcon /> : <TickIcon />}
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
  if (a.status === "remote") return a.wanted ? `waiting for ${senderName}` : a.evicted ? "removed to save space" : `on ${senderName}'s device`;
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
function typeColour(ext: string): [page: string, ink: string] {
  if (ext === "PDF") return ["#e5484d", "#000"];
  if (["MP3", "WAV", "M4A", "AAC", "FLAC", "OGG"].includes(ext)) return ["#e76f51", "#000"];
  if (["ZIP", "RAR", "7Z"].includes(ext)) return ["#8e4ec6", "#fff"];
  if (["DMG", "EXE", "APK"].includes(ext)) return ["#3e63dd", "#fff"];
  if (["MOV", "MP4"].includes(ext)) return ["#d6409f", "#000"];
  if (["DOC", "DOCX", "TXT"].includes(ext)) return ["#0090ff", "#000"];
  if (["XLS", "XLSX", "CSV"].includes(ext)) return ["#29a383", "#000"];
  return ["#64748b", "#fff"];
}

/** A file's type as a page, as on the Android app: its colour, a folded corner, and its extension along the foot. */
export function DocPage({ name }: { name: string }) {
  const ext = extension(name).toUpperCase().slice(0, 4);
  const [page, ink] = typeColour(ext);
  return (
    <svg viewBox="0 0 40 50" className="h-[50px] w-10 shrink-0" aria-hidden>
      <path d="M7 0H26.4L40 13.6V43Q40 50 33 50H7Q0 50 0 43V7Q0 0 7 0Z" fill={page} />
      <path d="M26.4 0V10.8Q26.4 13.6 29.2 13.6H40Z" fill="#000" opacity=".22" />
      <text x="20" y="44" textAnchor="middle" fontSize={ext.length > 3 ? 9 : 10} fontWeight="700" letterSpacing=".3" fill={ink}>
        {ext}
      </text>
    </svg>
  );
}

/**
 * Under a file streamed between paired devices, as on the phones: where it's read from, and what can be done. Your
 * own: streaming from this laptop (Stop sharing), stopped (Share again), or saved by them. One streamed to you:
 * streamed from its sender (Save copy, which keeps it here), offline while they're away, or stopped by them.
 */
function StreamStrip({ messages, progress, own, senderName, act, allow }: { messages: Message[]; progress: (Progress | undefined)[]; own: boolean; senderName: string; act: (what: "keep" | "stop" | "share") => Promise<void>; allow: () => boolean }) {
  const [busy, setBusy] = useState(false);
  const files = messages.map((m) => m.attachment!);
  const these = files.length === 1 ? "this" : "these";
  // Saving a copy: how much of it is here yet, as an upload shows.
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const saved = files.reduce((sum, f, i) => sum + Math.min(progress[i]?.bytesReceived ?? 0, f.size), 0);
  const run = (what: "keep" | "stop" | "share") => {
    if (!allow() || busy) return;
    setBusy(true);
    void act(what).finally(() => setBusy(false));
  };
  const [line, action] = own
    ? files.every((f) => f.kept)
      ? [`Saved by ${files.length === 1 ? "them" : "them all"}: no longer read from here`, undefined]
      : files.every((f) => f.stopped)
        ? ["You stopped sharing " + these, ["share", "Share again"] as const]
        : ["Streaming from this laptop", ["stop", "Stop sharing"] as const]
    : files.every((f) => f.status === "ready")
      ? ["Saved on this laptop", undefined]
      : files.some((f) => f.stopped)
        ? [`${senderName} stopped sharing ${these}`, undefined]
        : files.some((f) => f.status === "offline")
          ? [`Offline: it plays when ${senderName} is back`, undefined]
          : [`Streamed from ${senderName}`, ["keep", busy ? `Saving ${total > 0 ? Math.floor((saved / total) * 100) : 0}%` : files.length === 1 ? "Save copy" : "Save copies"] as const];
  return (
    <div className="flex items-center gap-2 px-1.5 pt-1 text-[13px]">
      <span className="flex min-w-0 flex-1 items-center gap-1.5 opacity-75">
        <StreamIcon size={14} />
        <span className="truncate">{line}</span>
      </span>
      {action && (
        <button
          onClick={() => run(action[0])}
          disabled={busy}
          className="shrink-0 rounded-md px-2 py-1 text-[14px] font-medium text-[#02679f] hover:bg-black/5 disabled:opacity-60 dark:text-[#9ddcf8] dark:hover:bg-black/20"
        >
          {action[1]}
        </button>
      )}
    </div>
  );
}
