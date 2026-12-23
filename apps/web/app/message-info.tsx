"use client";

import { useEffect, useState, type ReactNode } from "react";
import { previewKind, type Attachment, type Message, type MessageInfo } from "@landrop/protocol";
import { extension } from "./bubble";
import type { Recipient } from "./receipts";
import { Avatar, ClockIcon, CopyIcon, DoubleTickIcon, Sheet, formatBytes, formatDay, formatTime } from "./ui";

/**
 * Message info: the message, then everyone it went to, each with where it got to (read and when, delivered, or not yet)
 * and, for your own messages, whether they copied it and how often. Your own in the Wi-Fi Lounge: who on the other
 * LANDrops has seen it, and when.
 */
export function MessageInfoSheet({
  message,
  album,
  previewUrl,
  showReads,
  recipients,
  selfId,
  senderName,
  copiedCount,
  loadInfo,
  onClose,
}: {
  message: Message;
  /** The album the message stands for, when the info is for a whole album. */
  album?: Message[];
  /** Where its photo or video can be read for its size and length. */
  previewUrl?: string;
  /** Who has seen it: for your own messages, and anyone's in a group. */
  showReads: boolean;
  selfId?: string;
  /** Someone else's message in a group; undefined for your own. */
  senderName?: string;
  /** Kept current as people read and come online, so the sheet updates while it's open. */
  recipients: Recipient[];
  /** Bumped each time someone copies it while the sheet is open, to fetch who again. */
  copiedCount: number;
  loadInfo: () => Promise<MessageInfo>;
  onClose: () => void;
}) {
  const [info, setInfo] = useState<MessageInfo>();
  const [failed, setFailed] = useState(false);
  const readCount = recipients.filter((r) => r.read).length;
  // You're not someone it was sent to, even where your own devices are in the chat.
  const others = recipients.filter((r) => !(selfId && r.deviceIds.includes(selfId)));

  // Fetched again whenever someone else reads or copies it, for the time they did.
  useEffect(() => {
    let cancelled = false;
    loadInfo()
      .then((next) => !cancelled && setInfo(next))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadInfo is a new function each render
  }, [message.id, readCount, copiedCount]);

  const readAt = (r: Recipient) => {
    const times = info?.reads.filter((x) => r.deviceIds.includes(x.deviceId) && x.at !== undefined).map((x) => x.at!) ?? [];
    return times.length ? Math.min(...times) : undefined;
  };
  const copiesOf = (r: Recipient) => {
    const mine = info?.copies?.filter((c) => r.deviceIds.includes(c.deviceId)) ?? [];
    return mine.length ? { count: mine.reduce((n, c) => n + c.count, 0), last: Math.max(...mine.map((c) => c.last)) } : undefined;
  };
  const read = others.filter((r) => r.read).sort((a, b) => (readAt(a) ?? 0) - (readAt(b) ?? 0));
  const delivered = others.filter((r) => !r.read && r.delivered);
  const waiting = others.filter((r) => !r.delivered);
  const mine = !senderName;

  /** The offline list can be long (every browser that ever joined), so it starts short. */
  const [showAllWaiting, setShowAllWaiting] = useState(false);
  const WAITING_SHOWN = 4;

  const when = (at: number | undefined) => (at === undefined ? "" : `${formatDay(at)}, ${formatTime(at)}`);
  const person = (r: Recipient, state: "read" | "delivered" | "waiting") => {
    const copied = mine ? copiesOf(r) : undefined;
    const at = state === "read" ? readAt(r) : undefined;
    return (
      <li key={r.key} className="mx-3 flex items-center gap-3.5 rounded-2xl px-3 py-2.5">
        <Avatar name={r.name} seed={r.deviceIds[0]} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15.5px] font-medium">{r.name}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-muted">
            <span className={`flex shrink-0 ${state === "read" ? "text-[#0e7fb5] dark:text-[#53bdeb]" : ""}`}>
              {state === "waiting" ? <ClockIcon size={14} /> : <DoubleTickIcon />}
            </span>
            <span className="truncate tabular-nums">
              {state === "read" ? (at !== undefined ? `Read ${when(at)}` : info || failed ? "Read" : "Read …") : state === "delivered" ? "Delivered, not opened yet" : "Not delivered yet"}
            </span>
          </p>
        </div>
        {copied && (
          <span
            title={`Copied ${copied.count === 1 ? "once" : `${copied.count.toLocaleString()} times`}, last ${when(copied.last)}`}
            className="flex shrink-0 flex-col items-end gap-0.5"
          >
            <span className="flex items-center gap-1 rounded-full bg-chip-on px-2 py-0.5 text-[12.5px] font-medium tabular-nums text-chip-on-ink">
              <CopyIcon size={13} />
              {copied.count === 1 ? "Copied" : `Copied ${copied.count.toLocaleString()}×`}
            </span>
            <span className="text-[11.5px] tabular-nums text-muted">{formatTime(copied.last)}</span>
          </span>
        )}
      </li>
    );
  };

  const shownWaiting = showAllWaiting ? waiting : waiting.slice(0, WAITING_SHOWN);
  const hidden = waiting.length - shownWaiting.length;
  const text = album ? `🖼️ Album · ${album.length.toLocaleString()} items` : (message.text ?? `📄 ${message.attachment?.name ?? "Attachment"}`);
  return (
    <Sheet labelledBy="message-info-title" onClose={onClose}>
      <div className="px-6 pb-2 pt-3">
        <h2 id="message-info-title" className="text-[20px] font-semibold tracking-tight">
          Message info
        </h2>
        {/* The clamp sits on an inner element: on the padded box it would show a sliver of the next line. */}
        <div className={`mt-3 flex ${mine ? "justify-end" : "justify-start"}`}>
          <div
            className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 ${mine ? "bg-bubble-out text-bubble-out-ink" : "bg-bubble-in text-foreground"}`}
          >
            <span className="line-clamp-4 whitespace-pre-wrap break-words text-[14.5px] leading-snug">{text}</span>
          </div>
        </div>
        <p className={`mt-2 text-[12px] text-muted ${mine ? "text-right" : ""}`}>
          {senderName ? `Sent by ${senderName}, ` : "Sent "}
          {when(message.createdAt)}
        </p>
        {album ? <AlbumDetails album={album} /> : message.attachment && <FileDetails attachment={message.attachment} previewUrl={previewUrl} />}
      </div>
      {showReads && (
        <div className="max-h-[46dvh] overflow-y-auto pb-2 pt-2">
          {others.length > 0 && (
            <>
              <h3 className="px-6 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                {others.length === 1 ? "Sent to" : `Sent to ${others.length.toLocaleString()} people`}
              </h3>
              <ul>
                {read.map((r) => person(r, "read"))}
                {delivered.map((r) => person(r, "delivered"))}
                {shownWaiting.map((r) => person(r, "waiting"))}
              </ul>
              {(hidden > 0 || showAllWaiting) && waiting.length > WAITING_SHOWN && (
                <button
                  onClick={() => setShowAllWaiting((all) => !all)}
                  className="mx-6 rounded-xl px-3 py-2 text-[14px] font-medium text-accent transition-colors hover:bg-hover"
                >
                  {showAllWaiting ? "Show fewer" : `Show ${hidden.toLocaleString()} more not delivered yet`}
                </button>
              )}
              {mine && info?.copies && (
                <p className="px-6 pb-1 pt-3 text-[12px] leading-snug text-muted">Copies are counted when someone copies it in AirVite. Only you see them.</p>
              )}
            </>
          )}
          {others.length === 0 && !info?.seen && (
            <p className="px-6 py-8 text-center text-[14px] text-muted">Nobody else is in this chat, apart from your own devices.</p>
          )}
          {info?.seen && (
            <>
              <h3 className="px-6 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Seen on other AirVites</h3>
              {info.seen.length > 0 ? (
                <ul>
                  {info.seen.map((s) => (
                    <li key={s.id} className="mx-3 flex items-center gap-3.5 rounded-2xl px-3 py-2.5">
                      <Avatar name={s.name} seed={s.id} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15.5px] font-medium">{s.name}</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-muted">
                          <span className="flex shrink-0 text-[#0e7fb5] dark:text-[#53bdeb]">
                            <DoubleTickIcon />
                          </span>
                          <span className="truncate tabular-nums">Seen {when(s.at)}</span>
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-6 py-2 text-[14px] text-muted">Nobody on another AirVite has seen it yet.</p>
              )}
              <p className="px-6 pb-1 pt-3 text-[12px] leading-snug text-muted">Seen means it was on their screen. Only you see who.</p>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

/** A label and its value, one per line, like a file's Get Info. */
function Details({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-2xl bg-field px-4 py-3 text-[14px]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "JPG image", "PDF document", "MP4 video": what kind of file it is, in words. */
function typeName(a: Attachment): string {
  if (a.folder) return "Folder";
  if (a.mimeType === "application/pdf") return "PDF document";
  const ext = extension(a.name);
  const kind = { image: "image", video: "video", audio: "audio", text: "text file" }[a.mimeType.split("/")[0]!] ?? "file";
  return ext === "file" ? kind[0]!.toUpperCase() + kind.slice(1) : `${ext.toUpperCase()} ${kind}`;
}

/** Where the file is: kept by the host, streamed from its sender, or not there yet. */
function whereItIs(a: Attachment): string {
  switch (a.status) {
    case "ready":
      return "Kept on the host, checked against the sender's copy";
    case "live":
      return "Streams from the sender's device while it's online";
    case "uploading":
      return "Still sending";
    case "offline":
      return "Its sender is offline";
    default:
      return "Didn't finish sending";
  }
}

const duration = (seconds: number) => {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function FileDetails({ attachment: a, previewUrl }: { attachment: Attachment; previewUrl?: string }) {
  const kind = previewKind(a);
  // A photo's or video's size, and a video's length, read from the file itself.
  const [media, setMedia] = useState<{ width: number; height: number; seconds?: number }>();
  useEffect(() => {
    if (!previewUrl || (kind !== "image" && kind !== "video")) return;
    let live = true;
    if (kind === "image") {
      const img = new Image();
      img.onload = () => live && setMedia({ width: img.naturalWidth, height: img.naturalHeight });
      img.src = previewUrl;
    } else {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.onloadedmetadata = () => live && setMedia({ width: video.videoWidth, height: video.videoHeight, seconds: Number.isFinite(video.duration) ? video.duration : undefined });
      video.src = previewUrl;
      return () => {
        live = false;
        video.removeAttribute("src");
        video.load();
      };
    }
    return () => {
      live = false;
    };
  }, [previewUrl, kind]);

  const rows: [string, ReactNode][] = [
    ["Name", a.folder ? a.name.replace(/\.zip$/, "") : a.name],
    ["Type", typeName(a)],
    [
      "Size",
      <>
        {formatBytes(a.size)} <span className="text-muted">({a.size.toLocaleString()} bytes)</span>
      </>,
    ],
  ];
  if (a.folder) rows.push(["Files", a.folder.files.toLocaleString()]);
  if (media?.width) rows.push(["Dimensions", `${media.width} × ${media.height}`]);
  if (media?.seconds !== undefined) rows.push(["Length", duration(media.seconds)]);
  rows.push(["Where", whereItIs(a)]);
  return <Details rows={rows} />;
}

function AlbumDetails({ album }: { album: Message[] }) {
  const count = (kind: string) => album.filter((m) => (previewKind(m.attachment!) ?? "file") === kind || (kind === "file" && !["image", "video"].includes(previewKind(m.attachment!) ?? ""))).length;
  const parts = [
    [count("image"), "photo"],
    [count("video"), "video"],
    [count("file"), "file"],
  ]
    .filter(([n]) => n)
    .map(([n, word]) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`);
  const total = album.reduce((sum, m) => sum + m.attachment!.size, 0);
  const streamed = album.filter((m) => m.attachment!.status === "live").length;
  const rows: [string, ReactNode][] = [
    ["Items", parts.join(", ")],
    ["Size", formatBytes(total)],
    ["Where", streamed === album.length ? "Streams from the sender's device while it's online" : streamed ? `${album.length - streamed} kept on the host, ${streamed} streamed` : "Kept on the host"],
  ];
  return <Details rows={rows} />;
}
