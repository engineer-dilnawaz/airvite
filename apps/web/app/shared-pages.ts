"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { linkCount, previewKind, SHARED_PAGE, type ChatCounts, type Message, type SharedPage, type SharedTab } from "@landrop/protocol";

/**
 * Which count a message is in, by the host's rules (lan-server chat-counts.ts kinds): a photo or video (Media), another
 * file (Files), or neither. A streamed photo whose sender is away stays a photo, so it never moves between tabs.
 */
export function infoKind(m: Message): "photo" | "video" | "file" | undefined {
  const a = m.attachment;
  if (m.deleted || !a) return undefined;
  const listed = a.status === "ready" || a.status === "live" || a.status === "offline";
  if (listed && !a.folder) {
    const kind = previewKind(a);
    if (kind === "image") return "photo";
    if (kind === "video") return "video";
  }
  return listed || (a.folder && a.status === "uploading") ? "file" : undefined;
}

const inTab = (m: Message, tab: SharedTab) =>
  tab === "links" ? !m.deleted && linkCount(m.text) > 0 : tab === "media" ? /^(photo|video)$/.test(infoKind(m) ?? "") : infoKind(m) === "file";

/** What one chat has given of a list so far, newest first, and whether there's more. */
interface Source {
  items: Message[];
  older: boolean;
}

/**
 * The lists of several chats shown as one, newest first, only as far back as every one of them has been read: past the
 * oldest of one that has more, the others' would show ahead of messages it hasn't given yet.
 */
export function merged(sources: Source[]): Message[] {
  if (sources.length === 1) return sources[0]!.items;
  let frontier = -Infinity;
  for (const s of sources) if (s.older) frontier = Math.max(frontier, s.items.at(-1)?.createdAt ?? Infinity);
  return sources
    .flatMap((s) => s.items)
    .filter((m) => m.createdAt >= frontier)
    .sort((a, b) => b.createdAt - a.createdAt);
}

const NONE: ChatCounts = { messages: 0, photos: 0, videos: 0, files: 0, links: 0 };
const KEYS = Object.keys(NONE) as (keyof ChatCounts)[];

interface Read {
  key: string;
  /** The newest loaded message when the info opened: what came after is added here rather than read again. */
  upTo: number;
  counts: Record<string, ChatCounts>;
  lists: Partial<Record<SharedTab, Record<string, Source>>>;
}

/**
 * A chat info's Media, Files and Links, read from the host a page at a time as they're scrolled, as the Android app
 * lists them, and what the chat holds, kept by the host: never the whole chat's files in memory, nor counted here.
 * `loaded`: the chat's loaded messages, whose newest versions show (edited, deleted) and whose new ones join at once.
 */
export function useShared(chatIds: string[] | undefined, loaded: Message[], read: (chatId: string, tab: SharedTab, before?: string, limit?: number) => Promise<SharedPage>) {
  const key = chatIds?.join(" ");
  const [got, setGot] = useState<Read>();
  const here = got?.key === key ? got : undefined;
  const reading = useRef(new Set<string>());
  const newest = loaded.reduce((n, m) => Math.max(n, m.createdAt), 0);
  const newestRef = useRef(newest);
  useEffect(() => {
    newestRef.current = newest;
  });

  const readPages = (tab: SharedTab, more: boolean) => {
    if (!key || !chatIds) return;
    for (const chatId of chatIds) {
      const was = here?.lists[tab]?.[chatId];
      if (more ? !was?.older : was) continue;
      const busy = `${key} ${chatId} ${tab}`;
      if (reading.current.has(busy)) continue;
      reading.current.add(busy);
      // The first page small, so the info opens at once; then bigger ones, so a fling doesn't outrun them.
      read(chatId, tab, more ? was!.items.at(-1)?.id : undefined, more ? SHARED_PAGE * 4 : SHARED_PAGE)
        .then((page) =>
          setGot((g) => {
            const base = g?.key === key ? g : { key, upTo: newestRef.current, counts: {}, lists: {} };
            const had = base.lists[tab]?.[chatId];
            const items = more && had ? [...had.items, ...page.messages] : page.messages;
            return { ...base, counts: { ...base.counts, [chatId]: page.counts }, lists: { ...base.lists, [tab]: { ...base.lists[tab], [chatId]: { items, older: page.older } } } };
          }),
        )
        .catch(() => {})
        .finally(() => reading.current.delete(busy));
    }
  };

  // Opened: Media's first page, which brings the counts with it.
  useEffect(() => {
    if (key) readPages("media", false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once each time an info opens
  }, [key]);

  // An earlier message changed (deleted, its file removed): the host's counts read again. New ones are counted here.
  const changed = here ? loaded.filter((m) => m.createdAt <= here.upTo).map((m) => (m.deleted ? "d" : (m.attachment?.status ?? ""))).join() : "";
  const lastChanged = useRef(changed);
  useEffect(() => {
    if (lastChanged.current === changed) return;
    const first = !lastChanged.current;
    lastChanged.current = changed;
    if (first || !key || !chatIds) return;
    for (const chatId of chatIds)
      read(chatId, "links", undefined)
        .then((page) => setGot((g) => (g?.key === key ? { ...g, counts: { ...g.counts, [chatId]: page.counts } } : g)))
        .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when what's loaded changed
  }, [changed]);

  return useMemo(() => {
    if (!here || !chatIds) return undefined;
    const byId = new Map(loaded.map((m) => [m.id, m]));
    const since = loaded.filter((m) => m.createdAt > here.upTo).reverse();
    const counts = { ...NONE };
    for (const c of Object.values(here.counts)) for (const k of KEYS) counts[k] += c[k];
    for (const m of since) {
      if (m.deleted) continue;
      counts.messages++;
      const kind = infoKind(m);
      if (kind) counts[`${kind}s`]++;
      counts.links += linkCount(m.text);
    }
    const list = (tab: SharedTab) => {
      const sources = here.lists[tab];
      if (!sources) return undefined;
      const read = merged(chatIds.flatMap((id) => (sources[id] ? [sources[id]] : [])));
      const seen = new Set(read.map((m) => m.id));
      return [...since.filter((m) => !seen.has(m.id)), ...read.map((m) => byId.get(m.id) ?? m)].filter((m) => inTab(m, tab));
    };
    const tabs = { media: list("media"), files: list("files"), links: list("links") };
    return {
      counts,
      tabs,
      /** A tab shown: its first page read if it hasn't been; scrolled near its end: its next. */
      more: (tab: SharedTab) => readPages(tab, !!tabs[tab]),
      older: (tab: SharedTab) => Object.values(here.lists[tab] ?? {}).some((s) => s.older),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- readPages reads the same state
  }, [here, loaded, chatIds]);
}


export type Shared = NonNullable<ReturnType<typeof useShared>>;
