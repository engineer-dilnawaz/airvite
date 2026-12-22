"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isAvailable, previewKind, type Message } from "@landrop/protocol";
import { canOpenFile } from "./file-viewer";
import { ChatAvatar } from "./chat-list";
import type { OpenChat } from "./chat-view";
import { GroupIconArt } from "./group-icons";
import { Divider } from "./settings-kit";
import { Img, isHeic } from "./heic";
import { Avatar, BackIcon, DropdownMenu, FileIcon, FolderIcon, ImageIcon, LinkIcon, PeopleIcon, PlayIcon, StreamIcon, formatBytes, formatDay, useEscape } from "./ui";

type Tab = "media" | "files" | "links";

/** A link in a message, as the Android app finds them: http(s) or a bare "www.", without trailing punctuation. */
const LINK = /(https?:\/\/|www\.)[^\s<>"]+[^\s<>".,;:!?)\]]/g;

/** Every link sent in a chat, newest first, each with the message it came in; "www." ones get https in front. */
export function linksIn(messages: Message[]) {
  return messages
    .flatMap((m) => [...(m.text ?? "").matchAll(LINK)].map(([u]) => ({ url: u.startsWith("www.") ? `https://${u}` : u, message: m })))
    .reverse();
}

/** What a chat's Media and files lists, newest first: its photos and videos, and every other file. */
export function sharedIn(messages: Message[]) {
  // Streamed files whose sender went offline are listed too, so you can see what was shared and find it.
  const shared = messages.filter((m) => m.attachment && (isAvailable(m.attachment) || m.attachment.status === "offline")).reverse();
  const media = shared.filter((m) => isAvailable(m.attachment!) && !m.attachment!.folder && /^(image|video)$/.test(previewKind(m.attachment!) ?? ""));
  const inMedia = new Set(media);
  return { media, files: shared.filter((m) => !inMedia.has(m)) };
}

const EXT_COLOURS: [RegExp, string][] = [
  [/^PDF$/, "#E5484D"],
  [/^(MP3|WAV|M4A|AAC|FLAC|OGG)$/, "#E76F51"],
  [/^(ZIP|RAR|7Z)$/, "#8E4EC6"],
  [/^(DMG|EXE|APK)$/, "#3E63DD"],
  [/^(MOV|MP4)$/, "#D6409F"],
  [/^(DOC|DOCX|TXT)$/, "#0090FF"],
  [/^(XLS|XLSX|CSV)$/, "#29A383"],
];
/** The phones' extColour: a file's tile, coloured by its kind. */
const extColour = (ext: string) => EXT_COLOURS.find(([kind]) => kind.test(ext))?.[1] ?? "#64748B";

/** What a chat's info shows of who it's with: the chat's own fields. */
export type ChatInfoChat = Pick<OpenChat, "id" | "title" | "kind" | "icon" | "online" | "offline" | "connecting" | "subtitle">;

/**
 * Who a chat is with, opened from its name, as the phones' ChatFilesScreen: their face and whether they're here, then
 * the photos, files and links sent in it under tabs that stay at the top, each opening as in the chat. The Wi-Fi
 * Lounge's says who's in it and what it holds in place of whether it's here (`about`), and ends with its settings (`end`).
 */
export function ChatFiles({
  chat,
  about,
  end,
  onTitle,
  menu,
  messages,
  selfId,
  nameOf,
  urls,
  onOpenMedia,
  onOpenFile,
  onOpenFolder,
  onShowMessage,
  onClose,
}: {
  chat: ChatInfoChat;
  /** In place of the status under the name. */
  about?: ReactNode;
  /** After the tabs' lists. */
  end?: ReactNode;
  /** Clicking the big name: renaming the Lounge. */
  onTitle?: () => void;
  /** The ⋮ menu's items. */
  menu: { label: string; onSelect: () => void; danger?: boolean }[];
  messages: Message[];
  selfId?: string;
  nameOf: (id: string | undefined, fallback: string) => string;
  urls: (messageId: string) => { download: string; preview: string };
  onOpenMedia: (message: Message) => void;
  onOpenFile: (message: Message) => void;
  onOpenFolder: (message: Message) => void;
  /** Back to the chat, at this message. */
  onShowMessage: (message: Message) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>("media");
  // The name moves into the top bar once the big one has scrolled away.
  const [folded, setFolded] = useState(false);
  useEscape(onClose);
  const kindOf = (m: Message) => previewKind(m.attachment!);
  const { media, files } = sharedIn(messages);
  const links = linksIn(messages);
  const sender = (m: Message) => (m.senderId === selfId ? "You" : nameOf(m.senderId, m.senderName));
  const here = chat.kind === "private" && chat.online;
  const status = chat.subtitle.charAt(0).toUpperCase() + chat.subtitle.slice(1);

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`${chat.title}: info`} className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center px-1 pt-[env(safe-area-inset-top)] box-content md:box-border md:pt-0">
          <button onClick={onClose} aria-label="Back to the chat" title="Back" className="flex size-12 shrink-0 items-center justify-center rounded-full text-foreground">
            <BackIcon />
          </button>
          <div aria-hidden={!folded} className={`flex min-w-0 flex-1 items-center transition-all duration-200 ${folded ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0"}`}>
            <InfoFace chat={chat} size="header" />
            <span className="ml-3 min-w-0">
              <span className="block truncate text-[16px] font-semibold">{chat.title}</span>
              {!about && <span className={`block truncate text-[12.5px] ${here ? "text-chip-on-ink" : "text-muted"}`}>{status}</span>}
            </span>
          </div>
          <DropdownMenu label="More" buttonClass="!size-12 !text-foreground" items={menu} />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]" onScroll={(e) => setFolded(e.currentTarget.scrollTop > 160)}>
          <div className="flex flex-col items-center px-6 text-center">
            <InfoFace chat={chat} size="xl" />
            {onTitle ? (
              <button onClick={onTitle} title="Rename chat" className="mt-4 max-w-full px-2 transition-colors sq-10 hover:bg-hover">
                <h2 className="line-clamp-2 text-[24px] font-bold">{chat.title}</h2>
              </button>
            ) : (
              <h2 className="mt-4 line-clamp-2 text-[24px] font-bold">{chat.title}</h2>
            )}
            <div className="mt-1.5">
              {about ?? (
                <p className={`flex items-center justify-center text-[14px] ${here ? "text-chip-on-ink" : "text-muted"}`}>
                  {here && <Pulse />}
                  {status}
                </p>
              )}
            </div>
          </div>
          {/* What's been sent: the tabs stay at the top as it all scrolls. */}
          <div className="sticky top-0 z-10 mt-5 bg-panel px-2 pb-2.5">
            <Tabs
              items={[
                ["media", "Media", media.length, <ImageIcon key="i" size={20} />],
                ["files", "Files", files.length, <FileIcon key="i" size={20} />],
                ["links", "Links", links.length, <LinkIcon key="i" size={20} />],
              ]}
              selected={tab}
              onSelect={setTab}
            />
          </div>
          {tab === "media" ? (
            media.length === 0 ? (
              <Empty icon={<ImageIcon size={26} />} text="No photos or videos yet" />
            ) : (
              <ul className="grid grid-cols-3 gap-[3px] px-3 sm:grid-cols-4">
                {media.map((m) => {
                  const { preview } = urls(m.id);
                  return (
                    <li key={m.id} className="relative aspect-square overflow-hidden bg-field sq-10">
                      <button onClick={() => onOpenMedia(m)} className="block size-full" aria-label={`Open ${m.attachment!.name}`}>
                        {kindOf(m) === "image" ? (
                          <Img heic={isHeic(m.attachment!.mimeType, m.attachment!.name)} src={preview} alt="" loading="lazy" draggable={false} className="size-full object-cover" />
                        ) : (
                          <>
                            {/* "#t=0.1" makes iOS Safari show a frame instead of a blank box. */}
                            <video src={`${preview}#t=0.1`} muted playsInline preload="metadata" className="pointer-events-none size-full object-cover" />
                            <span className="absolute inset-0 flex items-center justify-center">
                              <span className="flex size-10 items-center justify-center pill bg-black/45 pl-0.5 text-white">
                                <PlayIcon size={16} />
                              </span>
                            </span>
                          </>
                        )}
                        {m.attachment!.status === "live" && (
                          // Streamed: kept where it was picked. On solid accent, clear over any picture.
                          <span className="absolute left-1.5 top-1.5 flex size-6 items-center justify-center pill bg-accent-fill text-white" title="Streamed, not uploaded">
                            <StreamIcon size={14} />
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
          ) : tab === "links" ? (
            links.length === 0 ? (
              <Empty icon={<LinkIcon size={26} />} text="No links yet" />
            ) : (
              <ul>
                {links.map(({ url, message: m }, i) => (
                  <li key={`${m.id}-${i}`}>
                    {i > 0 && <Divider />}
                    <a href={url} target="_blank" rel="noopener noreferrer" className="flex items-center px-4 py-2.5 transition-colors hover:bg-hover">
                      <span className="flex size-11 shrink-0 items-center justify-center bg-chip-on text-chip-on-ink sq-12">
                        <LinkIcon size={20} />
                      </span>
                      <span className="ml-3 min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium">{url.replace(/^[a-z]+:\/\//i, "").split("/")[0].replace(/^www\./, "")}</span>
                        <span className="block truncate text-[12.5px] text-[#027eb5] dark:text-[#53bdeb]">{url}</span>
                        <span className="block truncate text-[12px] text-muted">
                          {sender(m)} · {formatDay(m.createdAt)}
                        </span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )
          ) : files.length === 0 ? (
            <Empty icon={<FileIcon size={26} />} text="No files yet" />
          ) : (
            <ul>
              {files.map((m, i) => {
                const a = m.attachment!;
                const offline = a.status === "offline";
                const name = a.folder ? a.name.replace(/\.zip$/, "") : a.name;
                const ext = a.folder ? "" : (a.name.includes(".") ? a.name.slice(a.name.lastIndexOf(".") + 1) : "").toUpperCase().slice(0, 4);
                const opens = offline
                  ? () => onShowMessage(m)
                  : a.folder
                    ? () => onOpenFolder(m)
                    : canOpenFile(a.name, a.mimeType, a.status === "ready")
                      ? () => onOpenFile(m)
                      : undefined;
                const row = (
                  <>
                    <span className="flex size-11 shrink-0 items-center justify-center text-[11px] font-bold text-white sq-12" style={{ background: a.folder ? "#ffbc38" : extColour(ext) }}>
                      {a.folder ? <FolderIcon size={24} /> : ext || "FILE"}
                    </span>
                    <span className="ml-3 min-w-0 flex-1">
                      <span className="block truncate text-[15px]">{name}</span>
                      <span className="block truncate text-[12.5px] text-muted">
                        {formatBytes(a.size)} · {sender(m)} · {formatDay(m.createdAt)}
                        {offline && " · offline"}
                      </span>
                    </span>
                    {a.status === "live" && (
                      <span className="ml-3 shrink-0 text-accent" title="Streamed, not uploaded">
                        <StreamIcon />
                      </span>
                    )}
                  </>
                );
                const look = "flex w-full items-center px-4 py-2.5 text-left transition-colors hover:bg-hover";
                return (
                  <li key={m.id}>
                    {i > 0 && <Divider />}
                    {opens ? (
                      <button onClick={opens} className={look}>
                        {row}
                      </button>
                    ) : (
                      <a href={urls(m.id).download} download={a.name} className={look}>
                        {row}
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {end}
          <div className="h-8" />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The chat's face, as its header and the list draw it, at the info's 112 or the top bar's 40. */
function InfoFace({ chat, size }: { chat: ChatInfoChat; size: "xl" | "header" }) {
  if (size === "header") return <ChatAvatar chat={{ ...chat, offline: false }} size="header" />;
  return (
    // The dot sits on the square's corner, off the circle, as the phones' OnlineAvatar.
    <span className="relative shrink-0">
      {chat.kind === "everyone" ? (
        <span aria-hidden className="flex size-28 items-center justify-center pill bg-chip-on text-chip-on-ink">
          <PeopleIcon size={56} />
        </span>
      ) : chat.kind === "group" ? (
        <GroupIconArt id={chat.icon} className="block size-28 rounded-full" />
      ) : (
        <Avatar name={chat.title} seed={chat.id} size="xl" />
      )}
      {chat.kind === "private" && (chat.online || chat.connecting) && (
        <span aria-label={chat.online ? "online" : "connecting"} className="absolute bottom-0 right-0 flex size-4 items-center justify-center rounded-full bg-panel">
          <span className={`size-2.5 rounded-full ${chat.online ? "bg-online" : "bg-connecting"}`} />
        </span>
      )}
    </span>
  );
}

/** The phones' Pulse: a dot with a ring that keeps spreading out of it, softly: they're here. */
function Pulse() {
  return (
    <span aria-hidden className="relative mr-1.5 flex size-2.5 items-center justify-center">
      <span className="live-ping absolute size-[4.5px] rounded-full bg-accent/60" />
      <span className="size-[4.5px] rounded-full bg-accent" />
    </span>
  );
}

/** A tab with nothing in it: its icon on the soft accent, and what's missing. */
function Empty({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="page-in flex flex-col items-center py-[72px]">
      <span className="flex size-14 items-center justify-center pill bg-chip-on text-chip-on-ink">{icon}</span>
      <p className="mt-2.5 text-[14px] text-muted">{text}</p>
    </div>
  );
}

/**
 * The phones' Tabs: the names spread across, the open one in full ink with an accent bar under it that slides and
 * stretches to the next; counts sit in small pills beside the names.
 */
function Tabs<T extends string>({ items, selected, onSelect }: { items: [id: T, label: string, count: number, icon: ReactNode][]; selected: T; onSelect: (id: T) => void }) {
  const labels = useRef(new Map<T, HTMLElement>());
  const bar = useRef<HTMLSpanElement>(null);
  // Moved by hand, not through state: the bar follows the label it measures.
  useLayoutEffect(() => {
    const label = labels.current.get(selected);
    if (!label || !bar.current) return;
    bar.current.style.transform = `translateX(${label.offsetLeft - 6}px)`;
    bar.current.style.width = `${label.offsetWidth + 12}px`;
  }, [selected]);
  return (
    <div role="tablist" aria-label="Show" className="relative flex">
      {items.map(([id, label, count, icon]) => {
        const on = id === selected;
        return (
          <button key={id} role="tab" aria-selected={on} onClick={() => onSelect(id)} className="flex h-13 flex-1 items-center justify-center">
            <span
              ref={(el) => {
                if (el) labels.current.set(id, el);
              }}
              className={`flex items-center text-[15px] transition-colors ${on ? "font-semibold text-foreground" : "font-medium text-muted"}`}
            >
              <span className={`mr-2 ${on ? "text-chip-on-ink" : ""}`}>{icon}</span>
              {label}
              {count > 0 && (
                <span className={`ml-1.5 pill px-[7px] py-px text-[11.5px] font-semibold ${on ? "bg-chip-on text-chip-on-ink" : "bg-field text-muted"}`}>{count > 999 ? "999+" : count}</span>
              )}
            </span>
          </button>
        );
      })}
      <span
        ref={bar}
        aria-hidden
        className="absolute bottom-0 left-0 h-[3px] rounded-t-[3px] bg-accent transition-[transform,width] duration-300 ease-[cubic-bezier(0.34,1.3,0.64,1)]"
      />
    </div>
  );
}
