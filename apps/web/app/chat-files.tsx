"use client";

import { EmptyState } from "./empty-state";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isAvailable, previewKind, type Message } from "@landrop/protocol";
import { canOpenFile } from "./file-viewer";
import { BackIcon, FolderIcon, LinkIcon, PlayIcon, SaveIcon, StreamIcon, formatBytes, formatDay, useEscape } from "./ui";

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

/**
 * Everything shared in one chat, newest first, like WhatsApp's "Media, links and docs": photos and videos
 * in a grid, other files in a list, links found in messages. Pressing one opens it the same way as in the chat.
 */
export function ChatFiles({
  title,
  subtitle = "Media, files and links",
  intro,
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
  title: string;
  subtitle?: string;
  /** Shown above the tabs, scrolling with them: the Wi-Fi Lounge's info. */
  intro?: ReactNode;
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
  useEscape(onClose);
  const kindOf = (m: Message) => previewKind(m.attachment!);
  const { media, files } = sharedIn(messages);
  const links = linksIn(messages);
  const sender = (m: Message) => (m.senderId === selfId ? "You" : nameOf(m.senderId, m.senderName));

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`${title}: ${subtitle.toLowerCase()}`} className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      <header className="flex items-center gap-1 bg-bar px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6 md:pb-3 md:pt-3">
        <button onClick={onClose} className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-hover" aria-label="Back to the chat" title="Back">
          <BackIcon />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate text-[17px] font-medium">{title}</p>
          <p className="truncate text-[13px] text-muted">{subtitle}</p>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        {intro}
        <div role="tablist" aria-label="Show" className="sticky top-0 z-10 flex bg-bar px-2 md:px-6">
          {(
            [
              ["media", `Media (${media.length})`],
              ["files", `Files (${files.length})`],
              ["links", `Links (${links.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`relative flex-1 py-3 text-[14px] font-medium md:flex-none md:px-6 ${tab === id ? "text-accent" : "text-muted"}`}
            >
              {label}
              {tab === id && <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-accent" />}
            </button>
          ))}
        </div>
        {tab === "media" ? (
          media.length === 0 ? (
            <EmptyState kind="media" title="No photos or videos yet">Photos and videos sent in this chat show up here.</EmptyState>
          ) : (
            <ul className="grid grid-cols-3 gap-0.5 p-0.5 sm:grid-cols-4 md:grid-cols-6">
              {media.map((m) => {
                const { preview } = urls(m.id);
                return (
                  <li key={m.id} className="relative aspect-square overflow-hidden bg-field">
                    <button onClick={() => onOpenMedia(m)} className="block size-full" aria-label={`Open ${m.attachment!.name}`}>
                      {kindOf(m) === "image" ? (
                        // eslint-disable-next-line @next/next/no-img-element -- served by the LAN host, not optimisable by Next
                        <img src={preview} alt="" loading="lazy" draggable={false} className="size-full object-cover" />
                      ) : (
                        <>
                          {/* "#t=0.1" makes iOS Safari show a frame instead of a blank box. */}
                          <video src={`${preview}#t=0.1`} muted playsInline preload="metadata" className="pointer-events-none size-full object-cover" />
                          <span className="absolute inset-0 flex items-center justify-center">
                            <span className="flex size-9 items-center justify-center rounded-full bg-black/45 pl-0.5 text-white">
                              <PlayIcon size={20} />
                            </span>
                          </span>
                        </>
                      )}
                      {m.attachment!.status === "live" && (
                        <span className="absolute left-1.5 top-1.5 flex size-6 items-center justify-center rounded-full bg-black/50 text-white" title="Streamed, not uploaded">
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
            <EmptyState kind="links" title="No links yet">Links sent in this chat show up here.</EmptyState>
          ) : (
            <ul className="py-1">
              {links.map(({ url, message: m }, i) => (
                <li key={`${m.id}-${i}`} className="hover:bg-hover">
                  <a href={url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-4 px-5 py-2.5">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-chip-on text-chip-on-ink">
                      <LinkIcon />
                    </span>
                    <span className="min-w-0 flex-1">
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
          <EmptyState kind="files" title="No files yet">Files sent in this chat show up here.</EmptyState>
        ) : (
          <ul className="py-1">
            {files.map((m) => {
              const a = m.attachment!;
              const offline = a.status === "offline";
              const opens = offline
                ? () => onShowMessage(m)
                : a.folder
                  ? () => onOpenFolder(m)
                  : canOpenFile(a.name, a.mimeType)
                    ? () => onOpenFile(m)
                    : undefined;
              const row = (
                <>
                  {a.folder ? (
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-[#ffbc38] text-white">
                      <FolderIcon size={24} />
                    </span>
                  ) : (
                    <span className="flex h-10 w-[34px] shrink-0 items-end justify-center rounded-sm bg-[#e5484d] pb-1 text-[9px] font-bold uppercase text-white">
                      {a.name.includes(".") ? a.name.split(".").pop()!.slice(0, 4) : "file"}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{a.folder ? a.name.replace(/\.zip$/, "") : a.name}</span>
                    <span className="block truncate text-[12.5px] text-muted">
                      {formatBytes(a.size)} · {formatDay(m.createdAt)} · {sender(m)}
                      {offline && " · offline"}
                    </span>
                  </span>
                  {a.status === "live" && (
                    <span className="shrink-0 text-accent" title="Streamed, not uploaded">
                      <StreamIcon />
                    </span>
                  )}
                </>
              );
              return (
                <li key={m.id} className="flex items-center hover:bg-hover">
                  {opens ? (
                    <button onClick={opens} className="flex min-w-0 flex-1 items-center gap-4 py-2.5 pl-5 text-left">
                      {row}
                    </button>
                  ) : (
                    <a href={urls(m.id).download} download={a.name} className="flex min-w-0 flex-1 items-center gap-4 py-2.5 pl-5">
                      {row}
                    </a>
                  )}
                  {offline ? (
                    <span className="mr-3 size-10 shrink-0" />
                  ) : (
                    <a
                      href={urls(m.id).download}
                      download={a.name}
                      aria-label={`Save ${a.name}`}
                      title="Save"
                      className="mr-3 flex size-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-field hover:text-foreground"
                    >
                      <SaveIcon size={20} />
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>,
    document.body,
  );
}

