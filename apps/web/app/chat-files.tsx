"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { createPortal } from "react-dom";
import { LINK_PATTERN, previewKind, type ChatCounts, type Message, type SharedTab } from "@landrop/protocol";
import type { Shared } from "./shared-pages";
import { ChatAvatar } from "./chat-list";
import { Reveal, ToNewest, type OpenChat } from "./chat-view";
import { GroupIconArt } from "./group-icons";
import { Divider } from "./settings-kit";
import { Img, isHeic } from "./heic";
import { Avatar, BackIcon, ChatsIcon, DropdownMenu, FileIcon, FolderIcon, ImageIcon, LinkIcon, PeopleIcon, PlayIcon, StreamIcon, VideoIcon, formatBytes, formatDay, useEscape } from "./ui";
import { VideoStill } from "./video-still";
import { ZipIcon, streamBlur } from "./bubble";


/** The links in messages, in their order, each with the message it came in; "www." ones get https in front. */
function linksIn(messages: Message[]) {
  return messages.flatMap((m) => [...(m.text ?? "").matchAll(LINK_PATTERN)].map(([u]) => ({ url: u.startsWith("www.") ? `https://${u}` : u, message: m })));
}

/** How far ahead of the screen a chat info's list is read: a page is ~2,500 px of grid, so a fling rarely meets its end. */
const READ_AHEAD_SCREENS = 3;

/**
 * Scrolled faster than this (px a millisecond, ~120 tiles a second, ~3 MB/s of thumbnails) is a fling, faster than
 * Wi-Fi brings their pictures; slower, each tile reads its own. A fling is over once calm this long.
 */
const FLING_PX_PER_MS = 20;
const FLING_CALM_MS = 80;

/** The media tab's gap between tiles, as the phones' grid. */
const MEDIA_GAP = 3;

/**
 * Three squares to a row (four on a wide screen), as the phones'. Every row's height is known without drawing it, so only
 * the rows on screen are drawn: a chat of tens of thousands put them all on the page, and the pictures near its end
 * waited seconds behind the rest.
 */
function MediaGrid({ items, scroller, local, tile }: { items: Message[]; scroller: RefObject<HTMLDivElement | null>; local: boolean; tile: (m: Message, flinging: boolean) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  // Flung on another device: the tiles it passes read nothing across the Wi-Fi, as they're gone before their picture
  // could show (one fling through thousands read 94 MB). The moment it slows, those on screen read theirs. On the
  // computer that has them each is a quick read, so every tile shows its picture even mid-fling.
  const [flinging, setFlinging] = useState(false);
  useEffect(() => {
    const page = scroller.current;
    if (!page || local) return;
    let last = { top: page.scrollTop, at: performance.now() };
    let calm: ReturnType<typeof setTimeout> | undefined;
    const scrolled = () => {
      const now = { top: page.scrollTop, at: performance.now() };
      const fast = Math.abs(now.top - last.top) / Math.max(1, now.at - last.at) > FLING_PX_PER_MS;
      last = now;
      clearTimeout(calm);
      if (fast) setFlinging(true);
      calm = setTimeout(() => setFlinging(false), FLING_CALM_MS);
    };
    page.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      page.removeEventListener("scroll", scrolled);
      clearTimeout(calm);
    };
  }, [scroller, local]);
  const [width, setWidth] = useState(0);
  // Where the grid starts in the scrolling page: under the face, the name and the tabs, whose height can change.
  const [top, setTop] = useState(0);
  const [wide, setWide] = useState(() => matchMedia("(min-width: 640px)").matches);
  useEffect(() => {
    const query = matchMedia("(min-width: 640px)");
    const change = () => setWide(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  // After the page's own ref is set, which a layout effect here would run before.
  useEffect(() => {
    const el = box.current;
    const page = scroller.current;
    if (!el || !page) return;
    const sized = new ResizeObserver(() => {
      setWidth(el.clientWidth);
      setTop(el.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop);
    });
    sized.observe(el);
    for (let above = el.parentElement?.previousElementSibling; above; above = above.previousElementSibling) sized.observe(above);
    return () => sized.disconnect();
  }, [scroller]);
  const cols = wide ? 4 : 3;
  const side = width > 0 ? (width - MEDIA_GAP * (cols - 1)) / cols : 0;
  // React Compiler isn't on in this app; were it, it would leave this component as it is rather than memoize it wrongly.
  // eslint-disable-next-line react-hooks/incompatible-library
  const grid = useVirtualizer({
    count: Math.ceil(items.length / cols),
    getScrollElement: () => scroller.current,
    estimateSize: () => side + MEDIA_GAP,
    overscan: 4,
    scrollMargin: top,
  });
  // A new width changes every row's height.
  useEffect(() => grid.measure(), [grid, side]);
  return (
    <div className="px-3">
      <div ref={box} className="relative" style={{ height: grid.getTotalSize() }}>
        {width > 0 &&
          grid.getVirtualItems().map((row) => (
            <ul
              key={row.key}
              className="absolute inset-x-0 top-0 grid gap-[3px]"
              style={{ transform: `translateY(${row.start - top}px)`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
            >
              {items.slice(row.index * cols, (row.index + 1) * cols).map((m) => tile(m, flinging))}
            </ul>
          ))}
      </div>
    </div>
  );
}

export const counted = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

export type CountPart = { n: number; one: "message" | "photo" | "video" | "file" };

/** What a chat holds, as the host keeps it: its messages, photos, videos and files, zero parts left out. */
export function chatCounts(counts: ChatCounts | undefined): CountPart[] {
  if (!counts) return [];
  const parts: CountPart[] = [
    { n: counts.messages, one: "message" },
    { n: counts.photos, one: "photo" },
    { n: counts.videos, one: "video" },
    { n: counts.files, one: "file" },
  ];
  return parts.filter((p) => p.n);
}

const COUNT_ICONS = { message: ChatsIcon, photo: ImageIcon, video: VideoIcon, file: FileIcon };

/** What a chat holds as chips ("1,204 messages", "310 photos"…), as the phones: a chip that doesn't fit goes whole to the next line. */
export function CountChips({ parts, className = "" }: { parts: CountPart[]; className?: string }) {
  return (
    <div className={`flex flex-wrap justify-center gap-1.5 ${className}`}>
      {parts.map(({ n, one }) => {
        const Icon = COUNT_ICONS[one];
        return (
          <span key={one} className="flex items-center rounded-full bg-field py-[5px] pl-[9px] pr-[11px] text-[13px] text-muted">
            <Icon size={15} />
            <span className="ml-[5px] font-semibold text-foreground">{n.toLocaleString()}</span>&nbsp;{n === 1 ? one : `${one}s`}
          </span>
        );
      })}
    </div>
  );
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
export const extColour = (ext: string) => EXT_COLOURS.find(([kind]) => kind.test(ext))?.[1] ?? "#64748B";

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
  menu,
  shared,
  local,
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
  /** The ⋮ menu's items. */
  menu: { label: string; onSelect: () => void; danger?: boolean }[];
  /** Its lists and counts, read from the host a page at a time (shared-pages.ts); undefined until the first arrives. */
  shared: Shared | undefined;
  /** Shown on the computer that has the files (its own window), where each picture is a quick read. */
  local: boolean;
  selfId?: string;
  nameOf: (id: string | undefined, fallback: string) => string;
  urls: (messageId: string) => { download: string; preview: string; thumb: string };
  onOpenMedia: (message: Message) => void;
  onOpenFile: (message: Message) => void;
  onOpenFolder: (message: Message) => void;
  /** Back to the chat, at this message. */
  onShowMessage: (message: Message) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<SharedTab>("media");
  const scroller = useRef<HTMLDivElement>(null);
  const [down, setDown] = useState(false);
  // Where the tabs sit before they stick: another tab opens at its own start, the header and tabs left where they are.
  const tabsAt = useRef<HTMLDivElement>(null);
  const openTab = (next: SharedTab) => {
    const list = scroller.current;
    const at = tabsAt.current;
    if (list && at) {
      const start = at.getBoundingClientRect().bottom - list.getBoundingClientRect().top + list.scrollTop;
      if (list.scrollTop > start) list.scrollTop = start;
    }
    setTab(next);
  };
  const toTop = () => {
    const list = scroller.current;
    if (!list) return;
    // From far down, land near the top first, then glide the rest.
    if (list.scrollTop > 4000) list.scrollTop = 2000;
    list.scrollTo({ top: 0, behavior: "smooth" });
  };
  // Pictures that couldn't be read (a streamed file moved or deleted where it was picked): their mark, not a broken image.
  const [unreadable, setUnreadable] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const didShow = (id: string) => setShown((was) => (was.has(id) ? was : new Set(was).add(id)));
  const cantRead = (id: string) => setUnreadable((was) => (was.has(id) ? was : new Set(was).add(id)));
  // Tiles whose small picture the host couldn't make: those show the file itself instead, as the album does.
  const [thumbless, setThumbless] = useState<ReadonlySet<string>>(new Set());
  const noThumb = (id: string) => setThumbless((was) => (was.has(id) ? was : new Set(was).add(id)));
  // The name moves into the top bar once the big one has scrolled away.
  const [folded, setFolded] = useState(false);
  useEscape(onClose);
  const kindOf = (m: Message) => previewKind(m.attachment!);
  const media = shared?.tabs.media ?? [];
  const files = shared?.tabs.files ?? [];
  const links = linksIn(shared?.tabs.links ?? []);
  // Each tab's first page read when it's first shown; the next as its end comes near (the marker after the lists).
  useEffect(() => shared?.more(tab), [shared?.tabs[tab] === undefined, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  // Within a few screens of the end of what's read: the next page, checked as it's scrolled and as each page comes,
  // so a fling that reaches the end while one is being read carries on the moment it's in.
  const readOn = () => {
    const page = scroller.current;
    if (page && shared?.older(tab) && page.scrollHeight - page.scrollTop - page.clientHeight < page.clientHeight * READ_AHEAD_SCREENS) shared.more(tab);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as each page comes in
  useEffect(readOn, [shared?.tabs[tab]?.length, tab]);
  const sender = (m: Message) => (m.senderId === selfId ? "You" : nameOf(m.senderId, m.senderName));
  const here = chat.kind === "private" && chat.online;
  const status = chat.subtitle.charAt(0).toUpperCase() + chat.subtitle.slice(1);
  // Who it's with: what the chat holds in place of whether they're here, as the phones; your own chat and a group say what they are.
  const stats = chat.kind === "private" ? chatCounts(shared?.counts) : [];
  const presence = (
    <p className={`flex items-center justify-center text-[14px] leading-5 ${here ? "text-chip-on-ink" : "text-muted"}`}>
      {here && <Pulse />}
      <span className="line-clamp-2">{status}</span>
    </p>
  );

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`${chat.title}: info`} className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      <div className="relative mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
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
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]" onScroll={(e) => {
            readOn();
            setFolded(e.currentTarget.scrollTop > 160);
            setDown(e.currentTarget.scrollTop > 1200);
          }}>
          <div className="flex flex-col items-center px-6 text-center">
            <InfoFace chat={chat} size="xl" />
            <h2 className="mt-4 line-clamp-2 text-[24px] font-bold">{chat.title}</h2>
            <div className="mt-1.5">
              {about ??
                (!stats.length ? (
                  presence
                ) : here ? (
                  // Here: the dot on the face says so, so the line says what the chat holds.
                  <CountChips parts={stats} />
                ) : (
                  <StatsThenStatus stats={stats} status={presence} />
                ))}
            </div>
          </div>
          {/* What's been sent: the tabs stay at the top as it all scrolls. */}
          <div ref={tabsAt} className="h-5" />
          <div className="sticky top-0 z-10 bg-panel px-2 pb-2.5">
            <Tabs
              items={[
                ["media", "Media", shared ? shared.counts.photos + shared.counts.videos : 0, <ImageIcon key="i" size={20} />],
                ["files", "Files", shared?.counts.files ?? 0, <FileIcon key="i" size={20} />],
                ["links", "Links", shared?.counts.links ?? 0, <LinkIcon key="i" size={20} />],
              ]}
              selected={tab}
              onSelect={openTab}
            />
          </div>
          {tab === "media" ? (
            media.length === 0 ? (
              <Empty icon={<ImageIcon size={26} />} text="No photos or videos yet" />
            ) : (
              <MediaGrid
                items={media}
                scroller={scroller}
                local={local}
                tile={(m, flinging) => {
                  const { preview, thumb } = urls(m.id);
                  // Mid-fling, only a picture already shown shows (the browser has it); the rest wait for it to slow.
                  const waits = flinging && !shown.has(m.id);
                  const a = m.attachment!;
                  // Stream off: blurred in its place, as in the chat; one sent to you no longer opens.
                  const stopped = !!a.streamed && !!a.stopped;
                  const theirs = stopped && m.senderId !== selfId;
                  return (
                    <li key={m.id} className="relative aspect-square overflow-hidden bg-field sq-10">
                      <button onClick={theirs ? undefined : () => onOpenMedia(m)} className={`block size-full ${theirs ? "cursor-default" : ""} ${streamBlur(stopped)}`} aria-label={theirs ? `${a.name}, stream off` : `Open ${a.name}`}>
                        {theirs && a.thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element -- a data URL that came with the message
                          <img src={a.thumb} alt="" draggable={false} className="size-full object-cover" />
                        ) : waits ? null : unreadable.has(m.id) ? (
                          <span className={`flex size-full items-center justify-center text-muted ${stopped ? "blur-[3px]" : ""}`}>{kindOf(m) === "image" ? <ImageIcon size={28} /> : <VideoIcon size={28} />}</span>
                        ) : !thumbless.has(m.id) ? (
                          <>
                            {/* eslint-disable-next-line @next/next/no-img-element -- the host's thumbnail, already small */}
                            <img src={thumb} alt="" loading="lazy" decoding="async" draggable={false} onLoad={() => didShow(m.id)} onError={() => noThumb(m.id)} className="size-full object-cover" />
                            {kindOf(m) === "video" && (
                              <span className="absolute inset-0 flex items-center justify-center">
                                <span className="flex size-10 items-center justify-center pill bg-black/45 pl-0.5 text-white">
                                  <PlayIcon size={16} />
                                </span>
                              </span>
                            )}
                          </>
                        ) : kindOf(m) === "image" ? (
                          <Img heic={isHeic(m.attachment!.mimeType, m.attachment!.name)} src={preview} alt="" loading="lazy" draggable={false} onError={() => cantRead(m.id)} className="size-full object-cover" />
                        ) : (
                          <>
                            <VideoStill src={preview} onError={() => cantRead(m.id)} className="pointer-events-none size-full object-cover" />
                            <span className="absolute inset-0 flex items-center justify-center">
                              <span className="flex size-10 items-center justify-center pill bg-black/45 pl-0.5 text-white">
                                <PlayIcon size={16} />
                              </span>
                            </span>
                          </>
                        )}
                        {(a.streamed || a.status === "live") && a.mimeType !== "image/gif" && (
                          // Streamed, as the album's tiles say it: kept where it was picked. On solid accent, clear over any picture.
                          <span className="absolute left-1.5 top-1.5 flex size-6 items-center justify-center pill bg-accent-fill text-white" title="Streamed, not uploaded">
                            <StreamIcon size={14} />
                          </span>
                        )}
                      </button>
                    </li>
                  );
                }}
              />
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
                // A file AirVite can't show asks before saving, so a tap never downloads by itself.
                const opens = offline ? () => onShowMessage(m) : a.folder ? () => onOpenFolder(m) : () => onOpenFile(m);
                const row = (
                  <>
                    {ext === "ZIP" ? (
                      <ZipIcon className="size-11" />
                    ) : (
                      <span className="flex size-11 shrink-0 items-center justify-center text-[11px] font-bold text-white sq-12" style={{ background: a.folder ? "#ffbc38" : extColour(ext) }}>
                        {a.folder ? <FolderIcon size={24} /> : ext || "FILE"}
                      </span>
                    )}
                    <span className="ml-3 min-w-0 flex-1">
                      <span className="block truncate text-[15px]">{name}</span>
                      <span className="block truncate text-[12.5px] text-muted">
                        {formatBytes(a.size)} · {sender(m)} · {formatDay(m.createdAt)}
                        {/* A streamed one that can't be read now, stopped by its sender or with them away, says so, as on the phones. */}
                        {(offline || a.stopped || (a.streamed && m.senderId !== selfId && !here)) && " · streaming off"}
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
                    <button onClick={opens} className={look}>
                      {row}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {end}
          <div className="h-8" />
        </div>
        {/* Far down a tab: the way back to the top, as in an album. */}
        <div className="pointer-events-none absolute bottom-[max(1.25rem,env(safe-area-inset-bottom))] right-4 z-10">
          <Reveal show={down} kind="pop">
            <ToNewest
              count={0}
              up
              solid
              onClick={toTop}
            />
          </Reveal>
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
    // The dot sits on the circle's edge, where the square's corner meets it, as the phones' OnlineAvatar.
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
      {chat.kind === "private" && (
        <span aria-label={chat.online ? "online" : chat.connecting ? "connecting" : "offline"} className="absolute bottom-[7.4px] right-[7.4px] flex size-[18px] items-center justify-center rounded-full bg-panel">
          <span className={`size-3 rounded-full ${chat.online ? "bg-online" : chat.connecting ? "bg-connecting" : "bg-muted"}`} />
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

const STATS_SHOWN_MS = 2_500;

/**
 * Away, as the phones: the chat's counts, then whether they're here on a second slide it turns to once by itself;
 * after that it's swiped. Dots say which is shown.
 */
function StatsThenStatus({ stats, status }: { stats: CountPart[]; status: ReactNode }) {
  const strip = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  // Dragged with a mouse, as a finger swipes it: a trackpad scrolls it already.
  const drag = useRef<{ x: number; left: number }>(undefined);
  const turnTo = (to: number) => strip.current?.scrollTo({ left: to * strip.current.clientWidth, behavior: "smooth" });
  useEffect(() => {
    const turn = setTimeout(() => {
      const el = strip.current;
      if (el && el.scrollLeft === 0 && !drag.current) turnTo(1);
    }, STATS_SHOWN_MS);
    return () => clearTimeout(turn);
  }, []);
  return (
    <div className="flex w-full flex-col items-center">
      <div
        ref={strip}
        onScroll={(e) => setPage(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse" || e.button !== 0) return;
          drag.current = { x: e.clientX, left: e.currentTarget.scrollLeft };
          e.currentTarget.style.scrollSnapType = "none";
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) e.currentTarget.scrollLeft = drag.current.left - (e.clientX - drag.current.x);
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d) return;
          drag.current = undefined;
          e.currentTarget.style.scrollSnapType = "";
          const moved = e.clientX - d.x;
          turnTo(Math.abs(moved) > 30 ? (moved < 0 ? 1 : 0) : Math.round(d.left / e.currentTarget.clientWidth));
        }}
        onPointerCancel={(e) => {
          drag.current = undefined;
          e.currentTarget.style.scrollSnapType = "";
        }}
        className="flex h-[66px] w-full cursor-grab snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] active:cursor-grabbing"
      >
        <div className="flex w-full shrink-0 snap-center items-center justify-center">
          <CountChips parts={stats} />
        </div>
        <div className="flex w-full shrink-0 snap-center items-center justify-center">{status}</div>
      </div>
      <div className="mt-0.5 flex">
        {[0, 1].map((i) => (
          <button key={i} onClick={() => turnTo(i)} aria-label={i ? "When they were last here" : "What the chat holds"} className="flex size-4 items-center justify-center">
            <span className={`size-1.5 rounded-full ${page === i ? "bg-foreground" : "bg-muted/40"}`} />
          </button>
        ))}
      </div>
    </div>
  );
}
