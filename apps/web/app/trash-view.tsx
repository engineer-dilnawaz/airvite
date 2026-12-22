"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { TRASH_KEEP_MS, isAvailable, previewKind, type Message, type TrashedMessage } from "@landrop/protocol";
import { Bubble, TIME_GAP_MS } from "./bubble";
import { groupAlbums, tileKind, type ChatItem } from "./albums";
import { RowShell } from "./chat-view";
import { FileViewer, canOpenFile } from "./file-viewer";
import { MediaViewer } from "./media-viewer";
import { Avatar, BackIcon, CloseIcon, ICON_BUTTON, RestartIcon, TEXT_BUTTON, formatDay, formatTime, useEscape } from "./ui";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long Deleted for me still keeps a message: "21 days left", "1 day left". */
function daysLeft(deletedAt: number, now: number): string {
  const days = Math.max(1, Math.ceil((deletedAt + TRASH_KEEP_MS - now) / DAY_MS));
  return days === 1 ? "1 day left" : `${days} days left`;
}

/**
 * A chat's messages deleted for me, kept TRASH_KEEP_MS, drawn as the chat draws them (its wallpaper, bubbles, albums).
 * A click opens a photo, video or file to look at only, with no Copy or Save; Restore in the bar, or holding a
 * message, starts picking, and Restore then puts the picked back in the chat.
 */
export function TrashView({
  title,
  groupLike,
  selfId,
  nameOf,
  urls,
  load,
  onRestore,
  onClose,
}: {
  title: string;
  /** A group or the Lounge: senders are named. */
  groupLike: boolean;
  selfId?: string;
  nameOf: (id: string | undefined, fallback: string) => string;
  urls: (messageId: string) => { download: string; preview: string };
  load: () => Promise<TrashedMessage[]>;
  /** Puts these back; the chat hears each come back. */
  onRestore: (ids: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const [trashed, setTrashed] = useState<TrashedMessage[]>();
  const [now, setNow] = useState(0);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [viewing, setViewing] = useState<string>();
  /** What the viewer moves between: the one clicked, or its album's own. */
  const [viewingWithin, setViewingWithin] = useState<string[]>([]);
  const view = (id: string, within: string[] = [id]) => {
    setViewing(id);
    setViewingWithin(within);
  };
  const [reading, setReading] = useState<Message>();
  const [failed, setFailed] = useState(false);

  const refresh = () =>
    load().then(
      (list) => {
        setTrashed(list);
        setNow(Date.now());
      },
      () => setFailed(true),
    );
  useEffect(() => {
    void refresh();
    // Loaded once on opening; Restore loads it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopPicking = () => {
    setPicking(false);
    setPicked(new Set());
  };
  // Esc ends picking first, then closes.
  useEscape(() => (viewing || reading ? undefined : picking ? stopPicking() : onClose()));

  const messages = useMemo(() => (trashed ?? []).map((t) => t.message), [trashed]);
  const deletedAt = useMemo(() => new Map((trashed ?? []).map((t) => [t.message.id, t.deletedAt])), [trashed]);
  // Albums as in the chat; deleted notes each on their own, so each can be put back.
  const items = useMemo(
    () =>
      groupAlbums(messages).flatMap((item): Exclude<ChatItem, { kind: "deleted" }>[] =>
        item.kind === "deleted" ? item.messages.map((message, n) => ({ kind: "message" as const, message, index: item.index + n })) : [item],
      ),
    [messages],
  );
  const left = (id: string) => {
    const at = deletedAt.get(id);
    return at === undefined ? undefined : daysLeft(at, now);
  };

  const toggle = (ids: string[]) => {
    setPicking(true);
    setPicked((before) => {
      const next = new Set(before);
      const on = ids.some((id) => !next.has(id));
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const restore = async () => {
    const ids = [...picked];
    if (!ids.length) return;
    stopPicking();
    await onRestore(ids);
    await refresh();
  };

  // Photos and videos here, to move between full screen; only to look at.
  const media = messages.flatMap((m) => {
    const a = m.attachment;
    const kind = a && isAvailable(a) && !a.folder ? previewKind(a) : undefined;
    if (kind !== "image" && kind !== "video") return [];
    const sender = m.senderId === selfId ? "You" : nameOf(m.senderId, m.senderName);
    return [{ id: m.id, name: a!.name, kind, src: urls(m.id).preview, title: sender, when: `${formatDay(m.createdAt)}, ${formatTime(m.createdAt)}` }];
  });

  const avatar = (m: Message, own: boolean, startsRun: boolean) => {
    if (own) return undefined;
    if (!startsRun) return <span className="block size-8 shrink-0" />;
    return <Avatar name={nameOf(m.senderId, m.senderName)} seed={m.senderId ?? m.senderName} />;
  };

  const pickedCount = [...picked].length;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`${title}: deleted for me`} className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      {picking ? (
        <header className="z-10 flex h-16 shrink-0 items-center gap-1 bg-bar px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:gap-2 md:px-4 md:pt-0">
          <button onClick={stopPicking} className={`${ICON_BUTTON} text-foreground`} aria-label="Cancel selection">
            <CloseIcon />
          </button>
          <p className="min-w-0 flex-1 truncate pl-1 text-[17px] font-medium" aria-live="polite">
            {pickedCount ? `${pickedCount} selected` : "Pick to restore"}
          </p>
          <button onClick={() => void restore()} disabled={!pickedCount} className={TEXT_BUTTON}>
            Restore
          </button>
        </header>
      ) : (
        <header className="z-10 flex h-16 shrink-0 items-center gap-1 bg-bar px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:gap-3 md:px-4 md:pt-0">
          <button onClick={onClose} className={`${ICON_BUTTON} text-foreground`} aria-label="Back to the chat" title="Back">
            <BackIcon />
          </button>
          <div className="min-w-0 flex-1 pl-1">
            <p className="truncate text-[16px] font-medium leading-tight">{title}</p>
            <p className="truncate text-[13px] text-muted">Deleted for me · kept 30 days</p>
          </div>
          {messages.length > 0 && (
            <button onClick={() => setPicking(true)} className={`${ICON_BUTTON} text-foreground`} aria-label="Restore" title="Restore">
              <RestartIcon size={22} />
            </button>
          )}
        </header>
      )}
      <div className="wallpaper flex min-h-0 flex-1 flex-col">
        <main className="flex-1 overflow-y-auto pb-4 pl-3 pr-8 pt-2 md:pl-[7%] md:pr-[max(7%,2rem)]">
          <div className="mx-auto flex max-w-4xl flex-col">
            {failed ? (
              <p className="mx-auto mt-10 max-w-sm text-center text-[14px] text-muted">Couldn&apos;t load what you deleted. Try again in a moment.</p>
            ) : trashed && !messages.length ? (
              <p className="mx-auto mt-10 max-w-sm text-center text-[14px] text-muted">
                Nothing here. Messages you delete for yourself wait here for 30 days, so you can put them back.
              </p>
            ) : (
              trashed && (
                <p className="mx-auto mb-1 mt-1 text-center text-[13px] text-muted">Click Restore, or hold a message, to pick what to put back.</p>
              )
            )}
            {items.map((item) => {
              const m = item.kind === "album" ? item.messages[0]! : item.message;
              const prev = messages[item.index - 1];
              const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
              const startsRun = newDay || prev!.senderId !== m.senderId || m.createdAt - prev!.createdAt > TIME_GAP_MS;
              const own = m.senderId === selfId;
              if (item.kind === "album") {
                const ids = item.messages.map((x) => x.id);
                const all = item.caption ? [...ids, item.caption.id] : ids;
                const senderName = nameOf(m.senderId, m.senderName);
                return (
                  <RowShell
                    key={m.id}
                    at={m.createdAt}
                    newDay={newDay}
                    startsRun={startsRun}
                    recent={false}
                    selecting={picking}
                    selected={all.some((id) => picked.has(id))}
                    highlighted={false}
                    onToggle={() => toggle(all)}
                    onHold={() => toggle(all)}
                    label={`Select ${item.messages.length} photos and videos from ${senderName}`}
                  >
                    <Bubble
                      message={item.caption ? { ...m, text: item.caption.text, createdAt: item.caption.createdAt } : m}
                      nameOf={nameOf}
                      own={own}
                      showSender={groupLike && !own && startsRun}
                      first={startsRun}
                      downloadUrl=""
                      previewUrl=""
                      album={{
                        tiles: item.messages.map((x) => ({ message: x, src: urls(x.id).preview, kind: tileKind(x)!, local: false, own, senderName })),
                        onOpen: (id) => view(id, ids),
                      }}
                      onOpenMedia={() => view(m.id, ids)}
                      onOpenFolder={() => {}}
                      onReply={() => {}}
                      onLongPress={() => toggle(all)}
                      onQuoteTap={() => {}}
                      avatar={avatar(m, own, startsRun)}
                      browse
                      left={left(m.id)}
                    />
                  </RowShell>
                );
              }
              const a = m.attachment;
              const { download, preview } = urls(m.id);
              // A photo's caption is drawn under it, and picked and put back with it.
              const caption = item.kind === "message" ? item.caption : undefined;
              const all = caption ? [m.id, caption.id] : [m.id];
              return (
                <RowShell
                  key={m.id}
                  at={m.createdAt}
                  newDay={newDay}
                  startsRun={startsRun}
                  recent={false}
                  selecting={picking}
                  selected={all.some((id) => picked.has(id))}
                  highlighted={false}
                  onToggle={() => toggle(all)}
                  onHold={() => toggle(all)}
                  label={`Select message from ${nameOf(m.senderId, m.senderName)}`}
                >
                  <Bubble
                    message={caption ? { ...m, text: caption.text, createdAt: caption.createdAt } : m}
                    nameOf={nameOf}
                    own={own}
                    showSender={groupLike && !own && startsRun}
                    first={startsRun}
                    downloadUrl={download}
                    previewUrl={preview}
                    onOpenMedia={() => view(m.id)}
                    onOpenFolder={() => {}}
                    onOpenFile={a && isAvailable(a) && canOpenFile(a.name, a.mimeType) ? () => setReading(m) : undefined}
                    onReply={() => {}}
                    onLongPress={() => toggle(all)}
                    onQuoteTap={() => {}}
                    avatar={avatar(m, own, startsRun)}
                    browse
                    left={left(m.id)}
                  />
                </RowShell>
              );
            })}
          </div>
        </main>
      </div>
      {/* Just the one clicked (an album, its own), with nothing else to move to. */}
      {viewing && media.some((x) => x.id === viewing) && (
        <MediaViewer items={media.filter((x) => viewingWithin.includes(x.id))} startId={viewing} canCopy={false} onClose={() => setViewing(undefined)} />
      )}
      {reading?.attachment && (
        <FileViewer
          name={reading.attachment.name}
          mimeType={reading.attachment.mimeType}
          title={`${reading.senderId === selfId ? "You" : nameOf(reading.senderId, reading.senderName)} · ${formatDay(reading.createdAt)}`}
          size={reading.attachment.size}
          src={urls(reading.id).download}
          onClose={() => setReading(undefined)}
        />
      )}
    </div>,
    document.body,
  );
}
