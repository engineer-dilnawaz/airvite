"use client";

// The browser guest page: one chat with the phone that invited this browser, drawn with the app's own components
// (ChatView, Bubble, the viewers, Developer mode). Only what's the guest's alone is here: joining and turned away,
// the install strip, the end-to-end note, turning GuestConnection's state into the app's messages, and showing the
// phone's files, which it serves only sealed: each is read and opened here (blobs.ts) before anything can show it.

import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { BUBBLE_THUMB_STEPS, DELETE_FOR_EVERYONE_MS, GRID_THUMB_PX, bubbleThumbPx, isAvailable, previewKind, type Attachment, type Message } from "@landrop/protocol";
import { ChatView, type OpenChat } from "../chat-view";
import { tileKind } from "../albums";
import { AlbumView } from "../album";
import { AudioPage } from "../audio-card";
import { MediaViewer, type MediaItem } from "../media-viewer";
import { CantShowSheet, FileViewer, canOpenFile } from "../file-viewer";
import { ConnectionBar } from "../connection-bar";
import { DevBubble } from "../dev-mode";
import type { DevIssue, DevState } from "../host-update";
import { ConfirmRemoveSheet, CopyChoiceSheet, saveWordsAsText } from "../selection";
import { Toggle } from "../settings-kit";
import { BellIcon, BottomSheet, CopyIcon, EditIcon, ReplyIcon, TrashIcon, FILLED_BUTTON, LockIcon, Logo, SaveIcon, StreamIcon, TEXT_BUTTON, Toast, WifiIcon, copyText, formatBytes, formatDay, formatTime, toastMs, type ToastNotice } from "../ui";
import { draftStore, useDraft } from "../drafts";
import { movingName } from "../bubble";
import { isHeic } from "../heic";
import { blobCache } from "./blobs";
import { GuestSendError, dropped } from "./connection";
import type { GuestConnection, GuestMsg, GuestState } from "./types";

const CHAT = "guest";
const HOST = "host";
const DEV_KEY = "airvite.guest.devlog";
/** When the install sheet was last shown (epoch ms): at most once a day. */
const SHEET_KEY = "airvite.guest.installShown";
const DAY_MS = 86_400_000;
/** While the sheet waits for typing or a moving file to stop: how often it looks again. */
const SHEET_RETRY_MS = 5000;
/** Window errors go to the phone as issues while Developer mode is on: one at most this often. */
const ERROR_EVERY_MS = 30_000;
/** The phone's files up to this size are read whole, opened here and shown or played; bigger ones can only be saved. */
const OPEN_MAX = 200 * 1024 * 1024;
/** Audio is read as soon as its bubble shows (to draw and play it): up to this size; bigger is saved instead. */
const AUDIO_MAX = 16 * 1024 * 1024;
/** Videos the viewer reads while swiping by; a bigger one shows only when opened from its own bubble. */
const SWIPE_MAX = 32 * 1024 * 1024;
/** A host's HEIC photo full screen: the largest picture the host makes of it (BUBBLE_THUMB_STEPS). */
const VIEWER_PX = BUBBLE_THUMB_STEPS.at(-1)!;
/** Opened copies of the phone's files kept at once, the least recently shown let go first. */
const KEEP_BYTES = 256 * 1024 * 1024;
/** A clear pixel: a video's still while its own is read, so the bubble never reads the video for it. */
const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
/** A moment of silence: an audio bubble's sound while its own is read. */
const SILENT = "data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA==";
/** Where Save points for the phone's files: such a click is caught (saveClicks) and the file read, opened and saved. */
const SAVE = "#airvite-save:";

const load = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Not kept: only a convenience.
  }
};

/** Saves a file from its address, as the app's Save does. */
function download(url: string, name: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

// ---------- Developer mode: the app's own (dev-mode.tsx), fed through the bridge it reads in the laptop window ----------

/**
 * dev-mode.tsx reads Developer mode from `window.landrop.dev`, which the laptop app gives it. Here it's this page's:
 * on or off is kept in the browser, issues go to the phone (conn.report) and the list is the phone's (conn.askIssues).
 * A browser can't take a picture of its own window, so an issue's screenshots are added from the picker; and there's no
 * recording (no `frame`).
 */
function devBridge(conn: GuestConnection) {
  let on = load(DEV_KEY) === "1";
  const listeners = new Set<(state: DevState) => void>();
  const shots = new Map<string, Blob>();
  const urls = new Map<string, string>();
  // Filed ones' screenshots, read sealed from the phone once each.
  const filedShots = new Map<string, Promise<string | undefined>>();
  let lastError = 0;
  // Its screenshots by name as dev-mode.tsx asks for them (a ".jpg" with no "/"): the phone serves each small.
  const shotName = (id: string, n: number) => `g~${id}~${n}.jpg`;
  const asDev = (i: GuestState["issues"][number]): DevIssue => ({ id: i.id, title: i.title, points: i.points, shots: Array.from({ length: i.shots }, (_, n) => shotName(i.id, n)), at: i.at, uploaded: i.uploaded, status: i.status, fixedIn: i.fixedIn });
  // Waiting to send are this page's own; sent ones are the website's list, as the laptop shows them.
  const state = (): DevState => ({ on, issues: conn.state().issues.filter((i) => !i.uploaded).map(asDev) });
  const tell = () => {
    const now = state();
    for (const l of listeners) l(now);
  };
  conn.subscribe(tell);
  const report = (issue: { title: string; points: string[]; shots: Blob[] }) => {
    try {
      conn.report(issue);
      return undefined;
    } catch (e) {
      return e instanceof GuestSendError ? e.message : "Couldn't send it. Try again.";
    }
  };
  const dev = {
    get: async () => state(),
    set: async (next: boolean) => {
      on = next;
      keep(DEV_KEY, on ? "1" : null);
      tell();
      return state();
    },
    capture: async () => undefined,
    attach: async (bytes: Uint8Array) => {
      const name = `guest-shot-${Date.now()}-${shots.size}.jpg`;
      const blob = new Blob([bytes as BlobPart], { type: bytes[0] === 0x89 ? "image/png" : "image/jpeg" });
      shots.set(name, blob);
      const url = URL.createObjectURL(blob);
      urls.set(name, url);
      return { name, url };
    },
    shot: async (name: string) => {
      const own = urls.get(name);
      if (own) return own;
      const filed = /^g~(.+)~(\d+)\.jpg$/.exec(name);
      if (!filed) return undefined;
      let url = filedShots.get(name);
      if (!url) {
        url = conn.readShot(filed[1]!, Number(filed[2])).then(
          (blob) => URL.createObjectURL(blob),
          () => (filedShots.delete(name), undefined),
        );
        filedShots.set(name, url);
      }
      return url;
    },
    save: async (issue: { title: string; points: string[]; shots: string[] }) =>
      report({ title: issue.title, points: issue.points, shots: issue.shots.flatMap((n) => shots.get(n) ?? []) }),
    keepVideo: async () => undefined,
    video: async () => undefined,
    discard: async () => {},
    remove: async () => {},
    retry: async () => conn.askIssues(),
    // The phone's list, from the website: read once it answers, or what's here after a few seconds.
    shared: () =>
      new Promise<DevIssue[]>((resolve) => {
        const before = conn.state().issues;
        const done = () => {
          clearTimeout(timer);
          stop();
          resolve(conn.state().issues.filter((i) => i.uploaded).map(asDev));
        };
        const stop = conn.subscribe(() => conn.state().issues !== before && done());
        const timer = setTimeout(done, 4000);
        conn.askIssues();
      }),
    error: async ({ message, stack }: { message: string; stack?: string }) => {
      if (Date.now() - lastError < ERROR_EVERY_MS) return;
      lastError = Date.now();
      report({ title: message, points: stack ? [stack] : [], shots: [] });
    },
    onState: (listener: (state: DevState) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  window.landrop = { ...window.landrop, dev: dev as unknown as NonNullable<NonNullable<Window["landrop"]>["dev"]> };
  return {
    isOn: () => on,
    set: dev.set,
    onChange: (l: () => void) => {
      const each = () => l();
      listeners.add(each);
      return () => void listeners.delete(each);
    },
  };
}

// ---------- The guest's messages as the app's ----------

function toMessage(g: GuestMsg, selfId: string, selfName: string, hostName: string, own: boolean, local: boolean): Message {
  const f = g.file;
  let attachment: Attachment | undefined;
  if (f) {
    // Own: streamed from this page while it can read the file. The phone's: read from the phone, kept nowhere here.
    const status: Attachment["status"] = own ? (g.stream && !g.stream.live ? "offline" : "live") : "ready";
    const mime = f.mime || "application/octet-stream";
    // The phone's file too big to read whole and open here: a plain file, saved (opened while saving).
    const saveOnly = !own && (f.size > OPEN_MAX || (previewKind({ mimeType: mime, size: f.size }) === "audio" && f.size > AUDIO_MAX));
    attachment = {
      name: f.name,
      size: f.size,
      mimeType: saveOnly ? "application/octet-stream" : mime,
      status,
      // Own one this page can no longer read: no preview to show beside "offline".
      ...(f.thumb && (!own || local) && { thumb: f.thumb }),
      ...(f.ratio && { ratio: f.ratio }),
      ...(f.seconds !== undefined && { seconds: f.seconds }),
    };
  }
  return {
    id: g.id,
    chatId: CHAT,
    senderId: own ? selfId : HOST,
    senderName: own ? selfName : hostName,
    createdAt: g.at,
    ...(g.text !== undefined && { text: g.text }),
    ...(attachment && { attachment }),
    ...(g.album && { albumId: g.album.id, albumCount: g.album.count, albumIndex: g.album.index }),
    ...(g.replyTo && {
      replyTo: {
        id: g.replyTo.id,
        senderId: g.replyTo.from === "guest" ? selfId : HOST,
        senderName: g.replyTo.from === "guest" ? selfName : hostName,
        preview: g.replyTo.preview,
      },
    }),
    ...(own && g.pending && { waiting: true as const }),
    ...(g.edited && { editedAt: g.edited }),
    ...(g.deleted && { deleted: true as const }),
  };
}

// ---------- The page ----------

export function GuestApp({ conn }: { conn: GuestConnection }) {
  const s = useSyncExternalStore(conn.subscribe, conn.state);
  const [bridge] = useState(() => devBridge(conn));
  const dev = useSyncExternalStore(bridge.onChange, bridge.isOn);
  const hostName = s.host?.name ?? "Phone";
  const selfId = s.me?.guestId ?? "me";
  const selfName = s.me?.name ?? "You";

  useEffect(() => {
    document.title = s.host ? `${s.host.name} · AirVite` : "AirVite";
  }, [s.host]);

  // Own photos and videos are shown from this page's own copy: one address each, let go with the page.
  const localUrls = useRef(new Map<string, { file: File; url: string }>());
  const localUrl = (id: string) => {
    const file = conn.localFile(id);
    if (!file) return undefined;
    const kept = localUrls.current.get(id);
    if (kept?.file === file) return kept.url;
    if (kept) URL.revokeObjectURL(kept.url);
    const url = URL.createObjectURL(file);
    localUrls.current.set(id, { file, url });
    return url;
  };

  const { messages, byId, localPreviews } = useMemo(() => {
    const previews: Record<string, string> = {};
    const list = s.messages.map((g) => {
      const own = g.from === "guest";
      const url = own && g.file ? localUrl(g.id) : undefined;
      if (url) previews[g.id] = url;
      return toMessage(g, selfId, selfName, hostName, own, !!url);
    });
    return { messages: list, byId: new Map(list.map((m) => [m.id, m])), localPreviews: previews };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- localUrl reads the connection, which changes with `s`
  }, [s.messages, selfId, selfName, hostName]);

  const own = (m: Message) => m.senderId === selfId;

  // ---- The phone's files: sealed on the wire, so each is read and opened here, then shown from a blob: address ----
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [cache] = useState(() => blobCache(KEEP_BYTES, redraw));
  /** The whole file, when it's here; else it's read (when `start`) and undefined meanwhile. */
  const whole = (id: string, start = true) => cache.get(id, (onProgress) => conn.readFile(id, { onProgress }), start);
  /** Its small picture at `px`, likewise. */
  const small = (id: string, px: number, start = true) => cache.get(`${id}@${px}`, () => conn.readFile(id, { px }), start);
  // An album's bubble shows its first four: the rest are read only when the album opens.
  const unseen = useMemo(() => {
    const count = new Map<string, number>();
    const out = new Set<string>();
    for (const m of messages) {
      if (!m.albumId) continue;
      const n = count.get(m.albumId) ?? 0;
      count.set(m.albumId, n + 1);
      if (n >= 4) out.add(m.id);
    }
    return out;
  }, [messages]);
  /**
   * The phone's file as ChatView reads it, each part only read when asked for: a photo's or video's small picture (a
   * video's never the video itself), a GIF or a photo with no small picture whole, audio whole (to draw and play).
   */
  const hostUrls = (m: Message, start: boolean) => {
    const a = m.attachment!;
    const id = m.id;
    const kind = previewKind(a);
    const sized = (px: number) => (kind === "image" || kind === "video" ? (small(id, px, start) ?? (kind === "video" ? PIXEL : "")) : "");
    return {
      download: SAVE + id,
      get preview() {
        if (kind === "audio") return whole(id, start) ?? SILENT;
        if (kind !== "image") return whole(id, false) ?? "";
        const noSmall = cache.failed(`${id}@${GRID_THUMB_PX}`) || cache.failed(`${id}@${bubbleThumbPx(a.ratio)}`);
        // Its small picture stands in until the whole photo is here.
        return whole(id, start && (movingName(a) || noSmall)) ?? small(id, bubbleThumbPx(a.ratio), false) ?? small(id, GRID_THUMB_PX, false) ?? "";
      },
      // A grid tile's picture: an album's; a single bubble asks for its own size (`sized`).
      get thumb() {
        return m.albumId ? sized(GRID_THUMB_PX) : (small(id, GRID_THUMB_PX, false) ?? "");
      },
      sized,
    };
  };
  const urls = (id: string) => {
    const m = byId.get(id);
    if (m && own(m)) {
      const local = localPreviews[id] ?? localUrl(id) ?? "";
      return { download: local, preview: local, thumb: "", sized: () => "" };
    }
    if (!m?.attachment) return { download: "", preview: "", thumb: "", sized: () => "" };
    return hostUrls(m, !unseen.has(id));
  };

  // Save on the phone's files: read, opened and saved here, saying how far it's got.
  const savingNow = useRef(new Set<string>());
  const saveHost = (id: string) => {
    const a = byId.get(id)?.attachment;
    if (!a) return;
    const ready = whole(id, false);
    if (ready) return download(ready, a.name);
    if (savingNow.current.has(id)) return;
    savingNow.current.add(id);
    let shown = -1;
    say(`Saving ${a.name}…`);
    conn
      .readFile(id, {
        onProgress: (bytes) => {
          const pct = Math.floor((bytes / Math.max(1, a.size)) * 10) * 10;
          if (pct !== shown && pct < 100) {
            shown = pct;
            say(`Saving ${a.name}… ${pct}%`);
          }
        },
      })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        download(url, a.name);
        // The browser takes its copy as the download starts; the address goes once it surely has.
        setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
        say(`Saved ${a.name}`, true);
      })
      .catch(() => say(`Couldn't save ${a.name}. Try again.`))
      .finally(() => savingNow.current.delete(id));
  };
  const saveRef = useRef(saveHost);
  useEffect(() => {
    saveRef.current = saveHost;
  });
  // Every Save link to one of the phone's files (bubbles, viewers, sheets) is caught here, before the browser follows it.
  useEffect(() => {
    const caught = (e: MouseEvent) => {
      const href = (e.target as Element | null)?.closest?.("a")?.getAttribute("href");
      if (!href?.startsWith(SAVE)) return;
      e.preventDefault();
      saveRef.current(href.slice(SAVE.length));
    };
    document.addEventListener("click", caught, true);
    return () => document.removeEventListener("click", caught, true);
  }, []);
  const nameOf = (id: string | undefined, fallback: string) => (id === selfId ? selfName : id === HOST ? hostName : fallback);
  const sender = (m: Message) => (own(m) ? "You" : hostName);
  const when = (m: Message) => `${formatDay(m.createdAt)}, ${formatTime(m.createdAt)}`;

  const [toast, setToast] = useState<ToastNotice>();
  const say = (text: string, done = false) => setToast({ text, n: Date.now(), done });
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), toastMs(toast.text));
    return () => clearTimeout(timer);
  }, [toast]);
  /** Runs one of the connection's sends; what it says when it can't is the toast. */
  const attempt = (run: () => void) => {
    try {
      run();
      return true;
    } catch (e) {
      say(e instanceof GuestSendError ? e.message : "Couldn't send that. Try again.");
      return false;
    }
  };

  // ---- The message box ----
  const text = useDraft(CHAT);
  const [files, setFiles] = useState<File[]>([]);
  const [replyId, setReplyId] = useState<string>();
  /** One of your own messages whose words the box is changing, as on the laptop. */
  const [editingId, setEditingId] = useState<string>();
  const editing = editingId ? byId.get(editingId) : undefined;
  useEffect(() => draftStore.editing(editing ? CHAT : undefined), [editing]);
  const stopEditing = () => {
    setEditingId(undefined);
    draftStore.set(CHAT, "");
  };
  const send = (extra: File[] = []) => {
    const words = text.trim();
    if (editing) {
      if (!words) return;
      if (attempt(() => conn.edit(editing.id, words))) stopEditing();
      return;
    }
    const picked = [...files, ...extra];
    if (!picked.length && !words) return;
    const quoting = replyId && byId.has(replyId) ? replyId : undefined;
    const sent = attempt(() => (picked.length ? conn.share(picked, words || undefined, quoting) : conn.sendText(words, quoting)));
    if (!sent) return;
    draftStore.set(CHAT, "");
    setFiles([]);
    setReplyId(undefined);
  };

  // ---- Picking messages: press and hold ----
  const [picked, setPicked] = useState<string[]>([]);
  const pickedMessages = picked.flatMap((id) => byId.get(id) ?? []);
  const toggle = (ms: Message[]) =>
    setPicked((ids) => (ms.every((m) => ids.includes(m.id)) ? ids.filter((id) => !ms.some((m) => m.id === id)) : [...ids, ...ms.map((m) => m.id).filter((id) => !ids.includes(id))]));
  const wordsOf = (ms: Message[]) => ms.flatMap((m) => (m.text ? [ms.length > 1 ? `${sender(m)}: ${m.text}` : m.text] : [])).join("\n");
  const saveMessages = (ms: Message[]) => {
    for (const m of ms) if (m.attachment && isAvailable(m.attachment)) download(urls(m.id).download, m.attachment.name);
  };
  const savable = pickedMessages.filter((m) => m.attachment && isAvailable(m.attachment));
  /** One message picked, or one whole album: what Reply acts on, as on the laptop. */
  /** Your own, through to the phone and sent within DELETE_FOR_EVERYONE_MS: it can be changed or deleted for everyone. */
  const changeable = (m: Message) => own(m) && !m.waiting && !m.deleted && Date.now() - m.createdAt <= DELETE_FOR_EVERYONE_MS;
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const pickedOne = pickedMessages.length === 1 || (pickedMessages.length > 1 && pickedMessages[0]!.albumId && pickedMessages.every((m) => m.albumId === pickedMessages[0]!.albumId)) ? pickedMessages[0] : undefined;
  const [copying, setCopying] = useState<Message[]>();

  // ---- What's open over the chat ----
  const [viewing, setViewing] = useState<{ id: string; within?: string[] }>();
  const [album, setAlbum] = useState<{ ids: string[]; startId: string }>();
  const [reading, setReading] = useState<string>();
  const [cantShow, setCantShow] = useState<string>();
  const [listening, setListening] = useState<string>();
  /** One of the phone's files being read to open it (read in full, or played full screen once it's here). */
  const [opening, setOpening] = useState<{ id: string; listen: boolean }>();
  const openHost = (m: Message, listen: boolean) => {
    if (!whole(m.id, false)) return setOpening({ id: m.id, listen });
    if (listen) setListening(m.id);
    else setReading(m.id);
  };
  const openFile = (m: Message) => {
    const a = m.attachment!;
    if (!own(m) && previewKind(a) === "audio") return openHost(m, true);
    if (!canOpenFile(a.name, a.mimeType, true) || (!own(m) && a.size > OPEN_MAX)) return setCantShow(m.id);
    if (own(m)) setReading(m.id);
    else openHost(m, false);
  };
  const openingUrl = opening ? whole(opening.id) : undefined;
  const openingShown = useRef(-1);
  useEffect(() => {
    if (!opening) return;
    if (openingUrl) {
      if (opening.listen) setListening(opening.id);
      else setReading(opening.id);
      setOpening(undefined);
      openingShown.current = -1;
      return;
    }
    if (cache.failed(opening.id)) {
      say("Couldn't open it. Try again.");
      setOpening(undefined);
      openingShown.current = -1;
      return;
    }
    const a = byId.get(opening.id)?.attachment;
    const pct = a ? Math.floor((cache.progress(opening.id) / Math.max(1, a.size)) * 10) * 10 : 0;
    if (pct !== openingShown.current) {
      openingShown.current = pct;
      say(`Opening${a ? ` ${a.name}` : ""}… ${pct}%`);
    }
  });

  // ---- The install sheet: once one of yours is through, at most once a day, never while typing or a file moves ----
  const target = useMemo(installTarget, []);
  const [installing, setInstalling] = useState(false);
  const [wantSheet, setWantSheet] = useState(false);
  const wasPending = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set<string>();
    let through = false;
    for (const g of s.messages) {
      if (g.from !== "guest") continue;
      if (g.pending) now.add(g.id);
      else if (wasPending.current.has(g.id)) through = true;
    }
    wasPending.current = now;
    if (through && target) setWantSheet(true);
  }, [s.messages, target]);
  const busy = text.trim().length > 0 || files.length > 0;
  useEffect(() => {
    if (!wantSheet || installing) return;
    const look = () => {
      if (Date.now() - Number(load(SHEET_KEY) || 0) < DAY_MS) return setWantSheet(false);
      if (busy || conn.moving()) return;
      // Shown counts as shown: Not now (or any close) waits a day too.
      keep(SHEET_KEY, String(Date.now()));
      setWantSheet(false);
      setInstalling(true);
    };
    const first = setTimeout(look, 0);
    const timer = setInterval(look, SHEET_RETRY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [wantSheet, installing, busy, conn]);

  // ---- Joining, turned away, ended ----
  if (s.status === "removed") {
    return (
      <Cover
        title={`${hostName} ended this chat`}
        detail={target ? "Get the AirVite app to chat and share files with them on this Wi-Fi." : "Ask them to show their QR code again to chat."}
        bad
        action={target && { label: "Download", href: target.href }}
      />
    );
  }
  if (s.status === "denied") return <Cover title={s.why ?? "This invite can't be used."} detail="Ask the person who invited you for a new QR code." bad />;
  if (!s.host && s.waiting) return <Cover title={`Waiting for ${s.waiting} to let you in…`} detail="Keep this page open. You'll be in as soon as they answer." />;
  if (!s.host) return <Cover title={s.status === "offline" ? "Can't reach the phone" : "Joining…"} detail="Finding the phone that invited you on this Wi-Fi" />;

  const online = s.status === "online";
  const chat: OpenChat = {
    id: CHAT,
    title: hostName,
    kind: "private",
    online,
    offline: !online,
    connecting: s.status === "joining",
    subtitle: online ? "online" : s.status === "joining" ? "connecting…" : "offline",
    scope: {
      icon: <LockIcon size={20} />,
      title: "Just the two of you",
      body: `Messages and files here are sealed end to end, so only this browser and ${hostName} can read them, even though the address bar says "Not secure". They go straight over this Wi-Fi; nothing goes to the internet.`,
    },
  };

  cache.pin([reading, listening, viewing?.id]);
  const viewingMessages = viewing ? (viewing.within ? viewing.within.flatMap((id) => byId.get(id) ?? []) : messages) : [];
  const albumMessages = album ? album.ids.flatMap((id) => byId.get(id) ?? []) : [];
  const readingMessage = reading ? byId.get(reading) : undefined;
  const cantShowMessage = cantShow ? byId.get(cantShow) : undefined;
  const listeningMessage = listening ? byId.get(listening) : undefined;

  return (
    <div
      className="flex h-dvh flex-col bg-app text-foreground"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void dropped(e.dataTransfer).then((items) => items.length && attempt(() => conn.share(items)));
      }}
    >
      <ConnectionBar connection={s.status === "joining" ? "connecting" : online ? "online" : "offline"} onRetry={() => conn.retry()} />
      {target && <InstallStrip target={target} />}
      <section className="relative flex min-h-0 flex-1 flex-col">
        <ChatView
          chat={chat}
          messages={messages}
          selfId={selfId}
          nameOf={nameOf}
          urls={urls}
          composer={{
            files,
            // Gone when the chat was cleared: no reply to it.
            replyTo: replyId ? byId.get(replyId) : undefined,
            editing,
            cancelEdit: stopEditing,
            setText: (t) => draftStore.set(CHAT, t, true),
            removeFile: (index) => setFiles((fs) => fs.filter((_, i) => i !== index)),
            // Everything a guest shares stays on this page and the phone reads it from here: there's no upload.
            streams: () => true,
            mustStream: () => false,
            canStream: false,
            setStreams: () => {},
            chooseFiles: (picks) => setFiles((fs) => [...fs, ...picks]),
            cancelReply: () => setReplyId(undefined),
            send: (extra) => send(extra),
            wave: () => void attempt(() => conn.sendText("👋")),
            notice: (t) => say(t),
          }}
          headerAction={<DevSwitch on={dev} onChange={(on) => void bridge.set(on)} />}
          menu={[]}
          filesOnSender={{ onSave: (m) => saveHost(m.id) }}
          onGroupInfo={() => {}}
          onLoungeInfo={() => {}}
          onShowFiles={() => {}}
          onLeaveGroup={() => {}}
          onClearChat={() => {}}
          onOpenMedia={(m) => (!own(m) && m.attachment!.size > OPEN_MAX ? setCantShow(m.id) : setViewing({ id: m.id }))}
          onOpenFolder={() => {}}
          onOpenFile={openFile}
          // Straight from the tap: the browser only lets a picker open from one.
          onShareAgain={(m) => void conn.shareAgain([m.id]).catch((e) => say(e instanceof GuestSendError ? e.message : "Couldn't share it again."))}
          onWant={() => {}}
          onRetry={() => {}}
          onStream={async () => {}}
          onCopied={() => {}}
          onCopyChoice={(m) => setCopying([m])}
          localPreviews={localPreviews}
          onFocused={() => {}}
          onOpenSender={() => {}}
          receiptOf={(m) => (m.waiting ? undefined : "sent")}
          onReply={(m) => setReplyId(m.id)}
          onLongPress={(m) => toggle([m])}
          onOpenAlbum={(ms, id, item) => (item ? setViewing({ id, within: ms.map((m) => m.id) }) : setAlbum({ ids: ms.map((m) => m.id), startId: id }))}
          onLongPressAlbum={toggle}
          chatPinned={false}
          onTogglePinChat={() => {}}
          selection={
            picked.length
              ? {
                  menu: [
                    // Your own words can be changed while they may still be deleted for everyone: they show as edited.
                    ...(pickedOne && pickedMessages.length === 1 && changeable(pickedOne) && pickedOne.text && !pickedOne.attachment
                      ? [
                          {
                            label: "Edit",
                            icon: <EditIcon size={22} />,
                            onSelect: () => {
                              setEditingId(pickedOne.id);
                              setReplyId(undefined);
                              draftStore.set(CHAT, pickedOne.text ?? "");
                              setPicked([]);
                              setAlbum(undefined);
                            },
                          },
                        ]
                      : []),
                    ...(pickedOne
                      ? [
                          {
                            label: "Reply",
                            icon: <ReplyIcon size={22} />,
                            onSelect: () => {
                              setReplyId(pickedOne.id);
                              setPicked([]);
                            },
                          },
                        ]
                      : []),
                    ...(pickedMessages.some((m) => m.text) ? [{ label: "Copy", icon: <CopyIcon size={22} />, inBar: true, onSelect: () => setCopying(pickedMessages) }] : []),
                    ...(savable.length ? [{ label: savable.length === 1 ? "Save" : "Save all", icon: <SaveIcon size={22} />, inBar: true, onSelect: () => (saveMessages(savable), setPicked([])) }] : []),
                    { label: "Delete", icon: <TrashIcon />, danger: true, onSelect: () => setConfirmingRemove(true) },
                  ],
                  ids: new Set(picked),
                  onToggle: (m) => toggle([m]),
                  onToggleMany: toggle,
                  onCancel: () => setPicked([]),
                }
              : undefined
          }
        />
      </section>

      {confirmingRemove && pickedMessages.length > 0 && (
        <ConfirmRemoveSheet
          count={pickedMessages.length}
          trash={false}
          onForEveryone={
            pickedMessages.every(changeable)
              ? () => {
                  setConfirmingRemove(false);
                  if (attempt(() => conn.deleteForEveryone(pickedMessages.map((m) => m.id)))) setPicked([]);
                }
              : undefined
          }
          onForMe={() => {
            setConfirmingRemove(false);
            conn.hide(pickedMessages.map((m) => m.id));
            setPicked([]);
          }}
          onClose={() => setConfirmingRemove(false)}
        />
      )}
      {copying && (
        <CopyChoiceSheet
          count={copying.length}
          onCopy={() => {
            if (copyText(wordsOf(copying))) say(copying.length === 1 ? "Copied" : `Copied ${copying.length.toLocaleString()} messages`, true);
            setCopying(undefined);
            setPicked([]);
          }}
          onSaveText={() => {
            saveWordsAsText(wordsOf(copying), copying[0]?.createdAt ?? Date.now());
            setCopying(undefined);
            setPicked([]);
          }}
          onClose={() => setCopying(undefined)}
        />
      )}
      {album && albumMessages.length > 0 && (
        <AlbumView
          title={sender(albumMessages[0]!)}
          subtitle={`${formatDay(albumMessages[0]!.createdAt)} · ${Math.max(albumMessages.length, albumMessages[0]!.albumCount ?? 0).toLocaleString()} ${
            albumMessages.every((m) => tileKind(m) === "image") ? "photos" : albumMessages.some((m) => tileKind(m) === "file") ? "items" : "photos and videos"
          }`}
          // The phone's tiles read their pictures only as they're drawn.
          tiles={albumMessages.map((m) =>
            own(m)
              ? { message: m, src: urls(m.id).preview, kind: tileKind(m)!, local: !!localPreviews[m.id], own: true, senderName: sender(m) }
              : {
                  message: m,
                  get src() {
                    return hostUrls(m, true).preview;
                  },
                  get thumb() {
                    return hostUrls(m, true).sized(GRID_THUMB_PX);
                  },
                  kind: tileKind(m)!,
                  local: false,
                  own: false,
                  senderName: sender(m),
                },
          )}
          startId={album.startId}
          onPick={() => {}}
          onToggle={() => {}}
          onOpenItem={(id) => {
            const m = byId.get(id)!;
            if (previewKind(m.attachment!) === "audio") return own(m) ? setListening(id) : openHost(m, true);
            if (tileKind(m) === "file") return openFile(m);
            setViewing({ id, within: albumMessages.map((x) => x.id) });
          }}
          onSave={saveMessages}
          onClose={() => setAlbum(undefined)}
        />
      )}
      {listeningMessage?.attachment && (
        <AudioPage
          id={listeningMessage.id}
          name={listeningMessage.attachment.name}
          src={urls(listeningMessage.id).preview}
          size={listeningMessage.attachment.size}
          from={sender(listeningMessage)}
          when={when(listeningMessage)}
          onClose={() => setListening(undefined)}
          onError={() => {
            setListening(undefined);
            setCantShow(listeningMessage.id);
          }}
        />
      )}
      {viewing && (
        <MediaViewer
          items={viewingMessages.flatMap((m): MediaItem[] => {
            const a = m.attachment;
            const kind = a && isAvailable(a) ? previewKind(a) : undefined;
            if (kind !== "image" && kind !== "video") return [];
            if (own(m)) {
              const { preview, download: saveUrl } = urls(m.id);
              if (!preview) return [];
              return [{ id: m.id, name: a!.name, kind, src: preview, download: saveUrl, title: sender(m), when: when(m), size: a!.size }];
            }
            // The phone's: read whole only when drawn (the one shown and either side), its small picture until then;
            // a big video only when it's the one opened.
            if (kind === "video" && a!.size > SWIPE_MAX && m.id !== viewing.id) return [];
            const id = m.id;
            const still = () => small(id, bubbleThumbPx(a!.ratio), false) ?? small(id, GRID_THUMB_PX, false);
            // A HEIC photo, which this page can't draw: the host's largest JPEG of it instead, the whole photo only if
            // the host can't make one. Save still saves the photo itself.
            const heic = isHeic(a!.mimeType, a!.name) && !cache.failed(`${id}@${VIEWER_PX}`);
            return [
              {
                id,
                name: a!.name,
                // A video shows as its still until it's here.
                get kind() {
                  return kind === "video" && !whole(id, false) ? "image" : kind;
                },
                get src() {
                  return (heic ? small(id, VIEWER_PX) : whole(id)) ?? still() ?? "";
                },
                get thumb() {
                  return small(id, GRID_THUMB_PX) ?? PIXEL;
                },
                download: SAVE + id,
                title: sender(m),
                when: when(m),
                size: a!.size,
              },
            ];
          })}
          startId={viewing.id}
          onClose={() => setViewing(undefined)}
        />
      )}
      {readingMessage?.attachment && (
        <FileViewer
          name={readingMessage.attachment.name}
          mimeType={readingMessage.attachment.mimeType}
          title={`${sender(readingMessage)} · ${formatDay(readingMessage.createdAt)}`}
          size={readingMessage.attachment.size}
          src={own(readingMessage) ? urls(readingMessage.id).preview : (whole(readingMessage.id, false) ?? "")}
          download={urls(readingMessage.id).download}
          onClose={() => setReading(undefined)}
        />
      )}
      {cantShowMessage?.attachment && <CantShowSheet name={cantShowMessage.attachment.name} download={urls(cantShowMessage.id).download} onClose={() => setCantShow(undefined)} />}

      {installing && target && <InstallSheet target={target} hostName={hostName} apkSize={s.host?.apkSize} onClose={() => setInstalling(false)} />}
      <DevBubble />
      <Toast notice={toast} onGone={() => setToast(undefined)} />
    </div>
  );
}

/** Developer mode, in the header as the guest page's own switch: the app's Toggle, and its name where there's room. */
function DevSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label="Developer mode"
      title="Developer mode"
      onClick={() => onChange(!on)}
      className="mr-1 flex shrink-0 items-center gap-2 rounded-full py-1.5 pl-3 pr-1.5 transition-colors hover:bg-hover"
    >
      <span className="m3 hidden text-[13px] text-muted sm:inline">Developer mode</span>
      <span className="origin-right scale-75">
        <Toggle checked={on} />
      </span>
    </button>
  );
}

/** Joining, turned away or ended: the app's logo and what's happening, over the whole page; maybe one thing to do. */
function Cover({ title, detail, bad = false, action }: { title: string; detail: string; bad?: boolean; action?: { label: string; href: string } }) {
  return (
    <div role="status" aria-live="polite" className="flex h-dvh flex-col items-center justify-center gap-4 bg-bar px-10 text-center text-foreground">
      <span className={bad ? "text-danger" : "text-accent"}>
        <Logo size={88} animated={!bad} />
      </span>
      <p className="max-w-md text-[20px] font-medium">{title}</p>
      <p className="max-w-md text-[14px] leading-6 text-muted">{detail}</p>
      {action && (
        <a href={action.href} {...linkTarget(action.href)} className={`${FILLED_BUTTON} mt-2 w-full max-w-xs !py-3`}>
          {action.label}
        </a>
      )}
    </div>
  );
}

type InstallTarget = { href: string; android: boolean; os: string };
/** Where this browser gets the AirVite app: an Android phone from the phone itself, a computer from the releases; none on iPhone. */
function installTarget(): InstallTarget | undefined {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return undefined;
  if (/Android/i.test(ua)) return { href: "/g/app.apk", android: true, os: "Android" };
  if (/Macintosh|Mac OS X|Windows/.test(ua)) return { href: "https://github.com/engineer-dilnawaz/airvite/releases/latest", android: false, os: /Windows/.test(ua) ? "Windows" : "Mac" };
  return undefined;
}
const linkTarget = (href: string) => (href.startsWith("http") ? { target: "_blank", rel: "noopener" } : {});

/** The AirVite app, always offered under the header on Android and computers: logo, why, Install. None on iPhone. */
function InstallStrip({ target }: { target: InstallTarget }) {
  return (
    <div className="flex h-[56px] shrink-0 items-center gap-3 bg-gradient-to-r from-chip-on to-panel px-3">
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-panel text-accent">
        <Logo size={24} />
      </span>
      <span className="m3 min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium leading-5 text-foreground">Get the AirVite app</span>
        <span className="block truncate text-[12px] leading-4 text-chip-on-ink">Faster files, works in the background</span>
      </span>
      <a href={target.href} {...linkTarget(target.href)} className={`${FILLED_BUTTON} shrink-0 !px-4 !py-2`}>
        Install
      </a>
    </div>
  );
}

/** Why the app, in the phones' bottom sheet: what it is, where it comes from, three reasons, Install or Not now. */
function InstallSheet({ target, hostName, apkSize, onClose }: { target: InstallTarget; hostName: string; apkSize?: number; onClose: () => void }) {
  const line = target.android
    ? ["Free", ...(apkSize ? [formatBytes(apkSize)] : []), `downloads from ${hostName}, no internet needed`].join(" · ")
    : `Free · for ${target.os}`;
  const reasons = [
    { icon: <StreamIcon size={22} />, text: "Files keep moving with the screen off" },
    { icon: <WifiIcon size={22} />, text: "Chat with every device on your Wi-Fi" },
    { icon: <BellIcon size={22} />, text: "Notifications for new messages" },
  ];
  return (
    <BottomSheet label="Get AirVite" onClose={onClose}>
      <div className="flex flex-col items-center px-6 text-center">
        <span aria-hidden className="mb-3 flex size-16 items-center justify-center rounded-2xl bg-chip-on text-accent">
          <Logo size={40} />
        </span>
        <h2 className="text-[22px] font-semibold tracking-tight text-foreground">Get AirVite</h2>
        <p className="pt-1 text-[14px] text-muted">{line}</p>
      </div>
      <ul className="flex flex-col gap-4 px-8 pb-2 pt-6">
        {reasons.map((r) => (
          <li key={r.text} className="flex items-center gap-4 text-[15px] text-foreground">
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-chip-on text-chip-on-ink">
              {r.icon}
            </span>
            {r.text}
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-1 px-6 pb-2 pt-5">
        <a href={target.href} {...linkTarget(target.href)} onClick={onClose} className={`${FILLED_BUTTON} w-full !py-3.5 text-center !text-[16px]`}>
          Install
        </a>
        <button onClick={onClose} className={`${TEXT_BUTTON} w-full`}>
          Not now
        </button>
      </div>
    </BottomSheet>
  );
}
