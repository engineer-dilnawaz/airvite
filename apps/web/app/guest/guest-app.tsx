"use client";

// The browser guest page: one chat with the phone that invited this browser, drawn with the app's own components
// (ChatView, Bubble, the viewers, Developer mode). Only what's the guest's alone is here: joining and turned away,
// the install strip, the end-to-end note, turning GuestConnection's state into the app's messages, and showing the
// phone's files, which it serves only sealed: each is read and opened here (blobs.ts) before anything can show it,
// except videos and songs, which play while they download (stream.ts), still sealed on the wire.

import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { BUBBLE_THUMB_STEPS, DELETE_FOR_EVERYONE_MS, GRID_THUMB_PX, GUEST_PLAIN_MIN_BYTES, bubbleThumbPx, isAvailable, previewKind, routes, type Attachment, type Message } from "@landrop/protocol";
import { ChatView, type OpenChat } from "../chat-view";
import { tileKind } from "../albums";
import { AlbumView } from "../album";
import { AudioPage, isVoiceName } from "../audio-card";
import { MediaViewer, type MediaItem } from "../media-viewer";
import { CantShowSheet, FileViewer, canOpenFile } from "../file-viewer";
import { ConnectionBar } from "../connection-bar";
import { DevBubble } from "../dev-mode";
import type { DevIssue, DevState } from "../host-update";
import { ConfirmRemoveSheet, CopyChoiceSheet, saveWordsAsText } from "../selection";
import { Toggle } from "../settings-kit";
import { AvatarPhotos, BellIcon, BottomSheet, CopyIcon, EditIcon, RenameDialog, ReplyIcon, TrashIcon, FILLED_BUTTON, closeNewestDialog, LockIcon, Logo, SaveIcon, StreamIcon, TEXT_BUTTON, Toast, WifiIcon, copyText, formatBytes, formatDay, formatTime, toastMs, type ToastNotice } from "../ui";
import { draftStore, useDraft } from "../drafts";
import { movingName } from "../bubble";
import { isHeic } from "../heic";
import { blobCache } from "./blobs";
import { GuestSendError, dropped } from "./connection";
import { SplashMark } from "./splash-mark";
import { openStream, streamPlan, type StreamHandle } from "./stream";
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
/**
 * The phone's files up to this size are read whole, opened here and shown or played; bigger ones can only be saved.
 * Videos and songs that stream (stream.ts) have no limit: this is for those that can't (or whose stream failed).
 */
export const OPEN_MAX = 200 * 1024 * 1024;
/** Audio that doesn't stream (voice notes, or a type MSE won't take) is read as soon as its bubble shows: up to this size; bigger is saved instead. */
export const AUDIO_MAX = 16 * 1024 * 1024;
/** Videos the viewer reads while swiping by; a bigger one shows only when opened from its own bubble. */
export const SWIPE_MAX = 32 * 1024 * 1024;
/** A host's HEIC photo full screen: the largest picture the host makes of it (BUBBLE_THUMB_STEPS). */
export const VIEWER_PX = BUBBLE_THUMB_STEPS.at(-1)!;
/** Opened copies of the phone's files kept at once, the least recently shown let go first. */
export const KEEP_BYTES = 256 * 1024 * 1024;
/** A clear pixel: a video's still while its own is read, so the bubble never reads the video for it. */
export const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
/** A moment of silence: an audio bubble's sound while its own is read. */
export const SILENT = "data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA==";
/** Where Save points for the phone's files: such a click is caught (saveClicks) and the file read, opened and saved. */
export const SAVE = "#airvite-save:";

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

/** iPhone and iPad (which says it's a Mac): Save of a big file there goes by a plain link (GUEST_PLAIN_MIN_BYTES). */
export const IOS = typeof navigator !== "undefined" && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

/**
 * The phone's video or song plays while it downloads (stream.ts) where this browser can: never a voice note (small,
 * read whole and drawn as a wave), nor a song whose length the phone didn't say (the player would read it to find out).
 */
export function canStream(name: string, mime: string, size: number, seconds: number | undefined, stopped: boolean | undefined): boolean {
  const kind = previewKind({ mimeType: mime, size });
  if (stopped || (kind !== "video" && kind !== "audio")) return false;
  if (kind === "audio" && (isVoiceName(name) || seconds === undefined)) return false;
  return !!streamPlan(mime);
}

/** Saves a file from its address, as the app's Save does. */
export function download(url: string, name: string) {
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
 * A browser can't take a picture of its own window, so the first screenshot is the page redrawn from its DOM and more
 * come from the picker; and there's no recording (no `frame`).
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
  // A screenshot by name: one picked here, or a filed one's read sealed from the phone once each, small or `full` size.
  const filedShot = async (name: string, full: boolean) => {
    const own = urls.get(name);
    if (own) return own;
    const filed = /^g~(.+)~(\d+)\.jpg$/.exec(name);
    if (!filed) return undefined;
    const key = full ? name + "~full" : name;
    let url = filedShots.get(key);
    if (!url) {
      url = conn.readShot(filed[1]!, Number(filed[2]), full).then(
        (blob) => URL.createObjectURL(blob),
        () => (filedShots.delete(key), undefined),
      );
      filedShots.set(key, url);
    }
    return url;
  };
  const dev = {
    get: async () => state(),
    set: async (next: boolean) => {
      on = next;
      keep(DEV_KEY, on ? "1" : null);
      tell();
      return state();
    },
    // The page as it looks now, redrawn from the DOM (a browser can't take a picture of its own window).
    capture: async () => {
      const { domToBlob } = await import("modern-screenshot");
      const blob = await domToBlob(document.body, { type: "image/jpeg", quality: 0.85, width: innerWidth, height: innerHeight, scale: Math.min(devicePixelRatio, 2) });
      return dev.attach(new Uint8Array(await blob.arrayBuffer()));
    },
    attach: async (bytes: Uint8Array) => {
      const name = `guest-shot-${Date.now()}-${shots.size}.jpg`;
      const blob = new Blob([bytes as BlobPart], { type: bytes[0] === 0x89 ? "image/png" : "image/jpeg" });
      shots.set(name, blob);
      const url = URL.createObjectURL(blob);
      urls.set(name, url);
      return { name, url };
    },
    shot: (name: string) => filedShot(name, false),
    // Opened full screen: read again at full size (the list's is small).
    fullShot: (name: string) => filedShot(name, true),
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

function toMessage(g: GuestMsg, selfId: string, selfName: string, hostName: string, own: boolean, local: boolean, streams: boolean): Message {
  const f = g.file;
  let attachment: Attachment | undefined;
  if (f) {
    // Own: streamed from this page while it can read the file. The phone's: read from the phone, kept nowhere here.
    // Own one this page stopped sharing: the apps' own stopped stream, Share again in its strip.
    const stoppedByMe = own && !!g.stream?.stoppedByMe;
    const status: Attachment["status"] = own ? (g.stream && !g.stream.live && !stoppedByMe ? "offline" : "live") : f.stopped ? "live" : "ready";
    const mime = f.mime || "application/octet-stream";
    // The phone's file too big to read whole and open here, and that doesn't stream: a plain file, saved (opened while saving).
    const saveOnly = !own && !streams && (f.size > OPEN_MAX || (previewKind({ mimeType: mime, size: f.size }) === "audio" && f.size > AUDIO_MAX));
    attachment = {
      name: f.name,
      size: f.size,
      mimeType: saveOnly ? "application/octet-stream" : mime,
      status,
      // Own one this page can no longer read: no preview to show beside "offline".
      ...(f.thumb && (!own || local || stoppedByMe) && { thumb: f.thumb }),
      ...(f.ratio && { ratio: f.ratio }),
      ...(f.seconds !== undefined && { seconds: f.seconds }),
      // The phone stopped streaming it: the apps' stopped stream, its preview blurred in its place, nothing read.
      ...(!own && f.stopped && { streamed: true as const, stopped: true as const }),
      // Own one streaming from this page, or stopped here: Stop sharing or Share again in its strip, as the apps' own stream.
      ...(own && (g.stream?.live || stoppedByMe) && { streamed: true as const, ...(stoppedByMe && { stopped: true as const }) }),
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
    ...(g.reactions && { reactions: g.reactions.map((r) => ({ by: r.by === "guest" ? selfId : HOST, emoji: r.emoji })) }),
  };
}

// ---------- The page ----------

/**
 * Back stays on this page: it closes whatever is open on top, as Escape does, and with nothing open does nothing,
 * since a guest who left would have to scan the QR again. One extra history entry stands in front of the page and
 * is put back each time Back takes it. It is added on the first tap: Chrome's Back skips entries a page added
 * before the user touched it. (The guest's chat and a share link's page alike.)
 */
export function useBackGuard() {
  useEffect(() => {
    // A share link's address keeps its #s=…&k= (it's all the page has to open the link again on a reload); a guest's
    // invite is dropped from it once welcomed, so there's nothing after # to keep.
    const guard = () => history.pushState({ guestBack: true }, "", location.pathname + location.search + (/(?:^#|&)s=/.test(location.hash) ? location.hash : ""));
    const arm = () => {
      removeEventListener("pointerdown", arm, true);
      removeEventListener("keydown", arm, true);
      if (!history.state?.guestBack) guard();
    };
    const back = () => {
      closeNewestDialog();
      guard();
    };
    addEventListener("pointerdown", arm, true);
    addEventListener("keydown", arm, true);
    addEventListener("popstate", back);
    return () => {
      removeEventListener("pointerdown", arm, true);
      removeEventListener("keydown", arm, true);
      removeEventListener("popstate", back);
    };
  }, []);
}

/**
 * The host's face, as its own app draws it: its photo or picked animal from /api/peer/avatar (plain and
 * unauthenticated, as every LANDrop on the Wi-Fi reads it), read once per welcome (or `shared`); none there, the
 * default its id (`face`) picks. For AvatarPhotos: the seeds "guest" and "host" are the host.
 */
export function useHostFace(host: GuestState["host"]) {
  const face = host?.face;
  const [hostPhoto, setHostPhoto] = useState<string>();
  useEffect(() => {
    if (!host) return;
    let url: string | undefined;
    let live = true;
    fetch(routes.peerAvatar, { cache: "no-store" })
      .then((r) => (r.ok && r.headers.get("content-type")?.startsWith("image/") ? r.blob() : undefined))
      .then((b) => {
        if (!b || !live) return;
        url = URL.createObjectURL(b);
        setHostPhoto(url);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [host]);
  return useMemo(() => (seed: string) => (seed === CHAT || seed === HOST ? { photo: hostPhoto, art: face } : undefined), [hostPhoto, face]);
}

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

  useBackGuard();
  const hostFace = useHostFace(s.host);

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

  // ---- The phone's videos and songs, streamed: one MediaSource each while it's played (stream.ts) ----
  /** Streams by message id, and whether each is a video (let go when the viewer moves off it). */
  const streams = useRef(new Map<string, { handle: StreamHandle; video: boolean }>());
  /** Ones whose stream failed: played as before (unlocked whole, within OPEN_MAX / AUDIO_MAX) from then on. */
  const [failedStreams] = useState(() => new Set<string>());
  const [streamFails, streamFailed] = useReducer((n: number) => n + 1, 0);

  const { messages, byId, localPreviews } = useMemo(() => {
    const previews: Record<string, string> = {};
    const list = s.messages.map((g) => {
      const own = g.from === "guest";
      const url = own && g.file ? localUrl(g.id) : undefined;
      if (url) previews[g.id] = url;
      const f = g.file;
      return toMessage(g, selfId, selfName, hostName, own, !!url, !own && !!f && !failedStreams.has(g.id) && canStream(f.name, f.mime, f.size, f.seconds, f.stopped));
    });
    return { messages: list, byId: new Map(list.map((m) => [m.id, m])), localPreviews: previews };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- localUrl reads the connection, which changes with `s`
  }, [s.messages, selfId, selfName, hostName, streamFails]);

  const own = (m: Message) => m.senderId === selfId;

  // ---- The phone's files: sealed on the wire, so each is read and opened here, then shown from a blob: address ----
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [cache] = useState(() => blobCache(KEEP_BYTES, redraw));
  /** The whole file, when it's here; else it's read (when `start`) and undefined meanwhile. */
  const whole = (id: string, start = true) => cache.get(id, (onProgress) => conn.readFile(id, { onProgress }), start);
  /** Its small picture at `px`, likewise. */
  const small = (id: string, px: number, start = true) => cache.get(`${id}@${px}`, () => conn.readFile(id, { px }), start);
  /** The phone's video or song that streams (canStream), until its stream fails. */
  const streamsOf = (m: Message) => {
    const a = m.attachment;
    return !!a && !own(m) && !failedStreams.has(m.id) && canStream(a.name, a.mimeType, a.size, a.seconds, a.stopped);
  };
  /** Its stream's address: nothing is read until a player opens it. A new one once the last was let go. */
  const streamUrl = (m: Message) => {
    const a = m.attachment!;
    const id = m.id;
    const kept = streams.current.get(id);
    if (kept && !kept.handle.closed) return kept.handle.url;
    const plan = streamPlan(a.mimeType);
    if (!plan) return "";
    const video = previewKind(a) === "video";
    const handle = openStream({
      size: a.size,
      seconds: a.seconds,
      plan,
      read: (start, end, signal) => conn.readRange(id, start, end, signal),
      onEnd: (failed, played) => {
        if (streams.current.get(id)?.handle === handle) streams.current.delete(id);
        if (!failed) return redraw();
        // From now on it's unlocked whole first, as before streaming, where its size allows.
        failedStreams.add(id);
        streamFailed();
        if (a.size > (video ? OPEN_MAX : AUDIO_MAX)) say(played ? `Couldn't play the rest of ${a.name}. Save it to watch it all.` : `Couldn't play ${a.name} here. Save it instead.`);
      },
    });
    streams.current.set(id, { handle, video });
    return handle.url;
  };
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
        if (kind === "audio") return streamsOf(m) ? streamUrl(m) : (whole(id, start) ?? SILENT);
        if (kind !== "image") return whole(id, false) ?? "";
        const noSmall = cache.failed(`${id}@${GRID_THUMB_PX}`) || cache.failed(`${id}@${bubbleThumbPx(a.ratio)}`);
        // A HEIC photo the host can't make a JPEG of: the JPEG preview it sent with it, as this page can't draw HEIC.
        if (noSmall && a.thumb && isHeic(a.mimeType, a.name)) return small(id, bubbleThumbPx(a.ratio), false) ?? small(id, GRID_THUMB_PX, false) ?? a.thumb;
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
      // Stopped here: nothing of it is read any more, only its small preview is shown (blurred).
      return { download: local, preview: local || (m.attachment?.stopped && m.attachment.thumb) || "", thumb: "", sized: () => "" };
    }
    if (!m?.attachment) return { download: "", preview: "", thumb: "", sized: () => "" };
    // Stopped by the phone: nothing more is read of it, only what's already here is shown (blurred).
    return hostUrls(m, !unseen.has(id) && !m.attachment.stopped);
  };

  /** The host's HEIC photo with no picture this page can draw: no JPEG from the host (a laptop without a maker), no preview. */
  const heicBlank = (m: Message) => {
    const a = m.attachment;
    if (!a || own(m) || !isHeic(a.mimeType, a.name) || a.thumb || !cache.failed(`${m.id}@${VIEWER_PX}`)) return false;
    return !small(m.id, bubbleThumbPx(a.ratio), false) && !small(m.id, GRID_THUMB_PX, false);
  };

  // Save on the phone's files: read, opened and saved here, saying how far it's got.
  const savingNow = useRef(new Set<string>());
  const saveHost = (id: string) => {
    const a = byId.get(id)?.attachment;
    if (!a) return;
    // Too big for an iPhone to hold while it's unlocked: asked first, then saved by a plain link.
    if (IOS && a.size >= GUEST_PLAIN_MIN_BYTES) return setPlainAsk(id);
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
  /** A big file on an iPhone whose Save asks first: it would travel unencrypted. */
  const [plainAsk, setPlainAsk] = useState<string>();
  const savePlain = (id: string) => {
    setPlainAsk(undefined);
    const a = byId.get(id)?.attachment;
    if (!a) return;
    conn
      .plainLink(id)
      .then((path) => {
        download(path, a.name);
        say(`Saving ${a.name}…`, true);
      })
      .catch((e) => say(e instanceof GuestSendError ? e.message : `Couldn't save ${a.name}. Try again.`));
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
  // A queued edit or delete the phone refused: said once.
  const notice = s.notice;
  useEffect(() => {
    if (notice) say(notice.text);
  }, [notice?.n]); // eslint-disable-line react-hooks/exhaustive-deps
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
  /** Your own, through to the phone: its words can be edited any time (offline too: sent on reconnect), as in the app. */
  const editable = (m: Message) => own(m) && !m.waiting && !m.deleted;
  /** And sent within DELETE_FOR_EVERYONE_MS: it can be deleted for everyone. */
  const deletable = (m: Message) => editable(m) && Date.now() - m.createdAt <= DELETE_FOR_EVERYONE_MS;
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const pickedOne = pickedMessages.length === 1 || (pickedMessages.length > 1 && pickedMessages[0]!.albumId && pickedMessages.every((m) => m.albumId === pickedMessages[0]!.albumId)) ? pickedMessages[0] : undefined;
  const [copying, setCopying] = useState<Message[]>();

  // ---- What's open over the chat ----
  const [viewing, setViewing] = useState<{ id: string; within?: string[] }>();
  /** The one the viewer has on screen: the only video that streams. */
  const [shownId, setShownId] = useState<string>();
  // A streamed video the viewer moved off, or closed: let go, with what it had buffered.
  useEffect(() => {
    for (const [id, s] of streams.current) if (s.video && id !== shownId) s.handle.close();
  }, [shownId, viewing]);
  const [album, setAlbum] = useState<{ ids: string[]; startId: string }>();
  const [reading, setReading] = useState<string>();
  const [cantShow, setCantShow] = useState<string>();
  // The host's HEIC photo opened full screen with no picture to draw: the app's "can't show it, Save it" instead.
  const blankOpen = viewing && byId.get(viewing.id);
  const blank = !!blankOpen && heicBlank(blankOpen);
  useEffect(() => {
    if (!blank || !viewing) return;
    setViewing(undefined);
    setCantShow(viewing.id);
  }, [blank]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The app's own "Your name" sheet: the phone keeps the name and may refuse it (said in the toast). */
  const [renaming, setRenaming] = useState(false);
  const [listening, setListening] = useState<string>();
  /** One of the phone's files being read to open it (read in full, or played full screen once it's here). */
  const [opening, setOpening] = useState<{ id: string; listen: boolean }>();
  const openHost = (m: Message, listen: boolean) => {
    if (!whole(m.id, false)) return setOpening({ id: m.id, listen });
    if (listen) setListening(m.id);
    else setReading(m.id);
  };
  /** The phone's song full screen: streamed at once, or read whole first. */
  const listenHost = (m: Message) => (streamsOf(m) ? setListening(m.id) : openHost(m, true));
  const openFile = (m: Message) => {
    const a = m.attachment!;
    if (!own(m) && previewKind(a) === "audio") return listenHost(m);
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
  // Android, once Install is tapped: how to install what's downloading.
  const [installSteps, setInstallSteps] = useState(false);
  const installed = () => target?.android && setInstallSteps(true);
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
        action={target && { label: "Download", href: target.href }}
      />
    );
  }
  if (s.status === "denied") return <Cover {...inTwo(s.why ?? "This invite can't be used.", "Ask the person who invited you for a new QR code.")} onAction={s.why?.includes("out of date") ? { label: "Reload", run: () => location.reload() } : undefined} />;
  if (!s.host && s.waiting) return <Cover title={`Waiting for ${s.waiting} to let you in…`} detail="Keep this page open. You'll be in as soon as they answer." />;
  if (!s.host)
    return (
      <Cover
        title={s.status === "offline" ? "Can't reach the phone" : "Joining…"}
        detail="Finding the phone that invited you on this Wi-Fi"
        onAction={{ label: "Reconnect", run: () => conn.retry() }}
      />
    );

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
    <AvatarPhotos.Provider value={hostFace}>
    <div
      className="flex h-dvh flex-col bg-app text-foreground"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void dropped(e.dataTransfer).then((items) => items.length && attempt(() => conn.share(items)));
      }}
    >
      <ConnectionBar connection={s.status === "joining" ? "connecting" : online ? "online" : "offline"} onRetry={() => conn.retry()} />
      {target && <InstallStrip target={target} onInstall={installed} />}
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
          // The page shows no name or avatar of yours to tap: the chat menu is where you change it.
          menu={s.me ? [{ label: "Change your name", onSelect: () => setRenaming(true) }] : []}
          filesOnSender={{ onSave: (m) => saveHost(m.id) }}
          // Either side's message that says or carries something, once the phone has it (not deleted for everyone).
          reactions={{ react: (m, emoji) => void attempt(() => conn.react(m.id, emoji)), can: (m) => !m.deleted && !m.waiting && (m.text !== undefined || !!m.attachment) }}
          onGroupInfo={() => {}}
          onLoungeInfo={() => {}}
          onShowFiles={() => {}}
          onLeaveGroup={() => {}}
          onClearChat={() => {}}
          onOpenMedia={(m) => (!own(m) && m.attachment!.size > OPEN_MAX && !streamsOf(m) ? setCantShow(m.id) : setViewing({ id: m.id }))}
          onOpenFolder={() => {}}
          onOpenFile={openFile}
          // Straight from the tap: the browser only lets a picker open from one.
          onShareAgain={(m) => void conn.shareAgain([m.id]).catch((e) => say(e instanceof GuestSendError ? e.message : "Couldn't share it again."))}
          onWant={() => {}}
          onRetry={() => {}}
          // Your own: Stop sharing drops it from this page and the phone shows it stopped; Share again, straight from the tap.
          onStream={async (ms, what) => {
            const ids = ms.filter(own).map((m) => m.id);
            if (what === "stop") conn.stopSharing(ids);
            else if (what === "share") await conn.shareAgain(ids).catch((e) => say(e instanceof GuestSendError ? e.message : "Couldn't share it again."));
          }}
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
                    // Your own words can be changed any time: they show as edited.
                    ...(pickedOne && pickedMessages.length === 1 && editable(pickedOne) && pickedOne.text && !pickedOne.attachment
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
            pickedMessages.every(deletable)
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
            if (previewKind(m.attachment!) === "audio") return own(m) ? setListening(id) : listenHost(m);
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
            // Its stream failed: read whole and played, where it's small enough.
            if (failedStreams.has(listeningMessage.id) && listeningMessage.attachment!.size <= AUDIO_MAX) openHost(listeningMessage, true);
            else setCantShow(listeningMessage.id);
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
            const id = m.id;
            const still = () => small(id, bubbleThumbPx(a!.ratio), false) ?? small(id, GRID_THUMB_PX, false);
            // A video that streams: played only while it's the one on screen (one MediaSource), its still either side.
            // One too big to open whose stream failed: its still alone (Save still saves it).
            const streamed = kind === "video" && streamsOf(m);
            if (streamed || (kind === "video" && a!.size > OPEN_MAX)) {
              const on = () => streamed && id === shownId;
              return [
                {
                  id,
                  name: a!.name,
                  get kind() {
                    return on() ? "video" : "image";
                  },
                  get src() {
                    return on() ? streamUrl(m) : (still() ?? a!.thumb ?? "");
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
            }
            // The phone's: read whole only when drawn (the one shown and either side), its small picture until then;
            // a big video only when it's the one opened.
            if (kind === "video" && a!.size > SWIPE_MAX && m.id !== viewing.id) return [];
            // A HEIC photo, which Chrome can't draw: never the photo itself, but the host's largest JPEG of it, else a
            // smaller one, else the preview it sent with it; with none of those, "can't show" (heicBlank). Save still
            // saves the photo itself.
            const heic = isHeic(a!.mimeType, a!.name);
            const jpeg = heic && !cache.failed(`${id}@${VIEWER_PX}`);
            return [
              {
                id,
                name: a!.name,
                // A video shows as its still until it's here.
                get kind() {
                  return kind === "video" && !whole(id, false) ? "image" : kind;
                },
                get src() {
                  if (heic) return (jpeg ? small(id, VIEWER_PX) : undefined) ?? still() ?? a!.thumb ?? PIXEL;
                  return whole(id) ?? still() ?? "";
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
          onShow={setShownId}
          onClose={() => {
            setViewing(undefined);
            setShownId(undefined);
          }}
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
      {renaming && s.me && (
        <RenameDialog
          current={s.me.name}
          onCancel={() => setRenaming(false)}
          onSave={(name) => {
            if (attempt(() => conn.rename(name))) setRenaming(false);
          }}
        />
      )}
      {plainAsk && byId.get(plainAsk)?.attachment && <PlainSaveSheet name={byId.get(plainAsk)!.attachment!.name} size={byId.get(plainAsk)!.attachment!.size} onSave={() => savePlain(plainAsk)} onClose={() => setPlainAsk(undefined)} />}
      {cantShowMessage?.attachment && <CantShowSheet name={cantShowMessage.attachment.name} download={urls(cantShowMessage.id).download} onClose={() => setCantShow(undefined)} />}

      {installing && target && <InstallSheet target={target} hostName={hostName} apkSize={s.host?.apkSize} onClose={() => setInstalling(false)} onInstall={installed} />}
      {installSteps && <InstallSteps onClose={() => setInstallSteps(false)} />}
      <DevBubble />
      <Toast notice={toast} onGone={() => setToast(undefined)} />
    </div>
    </AvatarPhotos.Provider>
  );
}

/**
 * Save of a big file on an iPhone, asked first: Safari can't hold it to unlock it, so it would come as a plain download,
 * which anyone on this Wi-Fi could see. Nothing is sent until "Save anyway".
 */
export function PlainSaveSheet({ name, size, onSave, onClose }: { name: string; size: number; onSave: () => void; onClose: () => void }) {
  return (
    <BottomSheet label="Save without encryption?" onClose={onClose}>
      <div className="px-6 text-center">
        <h2 className="text-[20px] font-semibold tracking-tight text-foreground">Save without encryption?</h2>
        <p className="pt-2 text-[14px] leading-6 text-muted">
          This big file will travel unencrypted on the Wi-Fi. Save anyway?
        </p>
        <p className="truncate pt-1 text-[13px] text-muted">
          {name} · {formatBytes(size)}
        </p>
      </div>
      <div className="flex flex-col gap-1 px-6 pb-2 pt-5">
        <button onClick={onSave} className={`${FILLED_BUTTON} w-full !py-3.5 !text-[16px]`}>
          Save anyway
        </button>
        <button onClick={onClose} className={`${TEXT_BUTTON} w-full`}>
          Cancel
        </button>
      </div>
    </BottomSheet>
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

/** What the sender's device said (`why`) as a cover's heading and what to do: its first sentence, then the rest. */
export function inTwo(why: string, next: string): { title: string; detail: string } {
  const end = why.indexOf(". ");
  return end < 0 ? { title: why.replace(/\.$/, ""), detail: next } : { title: why.slice(0, end), detail: why.slice(end + 2) };
}

/**
 * Before the page has anything to show (opening, waiting to be let in, turned away, ended), for a guest and a share link
 * alike: the website's wall, its card, and the name drawing itself. Always dark, like the site that leads here.
 */
export function Cover({ title, detail, action, onAction }: { title: string; detail: string; action?: { label: string; href: string }; onAction?: { label: string; run: () => void } }) {
  const button = `${FILLED_BUTTON} mt-2 w-full !sq-16 !bg-[#04785a] !py-4 !text-[16px] !font-medium`;
  return (
    <div className="share-page flex min-h-dvh items-center justify-center px-3 py-8 text-center text-foreground">
      <div role="status" aria-live="polite" className="sq-28 flex w-full max-w-[460px] flex-col items-center gap-4 bg-[#161f24] px-6 py-10 sm:px-10 sm:py-12">
        <SplashMark />
        <p className="mt-3 text-[28px] font-medium leading-[1.15] tracking-[-0.03em] [overflow-wrap:anywhere] [text-wrap:balance]">{title}</p>
        <p className="text-[16px] leading-6 text-[#a5b3b6] [text-wrap:balance]">{detail}</p>
        {action && (
          <a href={action.href} {...linkTarget(action.href)} className={button}>
            {action.label}
          </a>
        )}
        {onAction && (
          <button onClick={onAction.run} className={button}>
            {onAction.label}
          </button>
        )}
      </div>
    </div>
  );
}

export type InstallTarget = { href: string; android: boolean; os: string };
/** Where this browser gets the AirVite app: an Android phone from the phone itself, a computer from the releases; none on iPhone. */
export function installTarget(): InstallTarget | undefined {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return undefined;
  if (/Android/i.test(ua)) return { href: "/g/app.apk", android: true, os: "Android" };
  if (/Macintosh|Mac OS X|Windows/.test(ua)) return { href: "https://github.com/engineer-dilnawaz/airvite/releases/latest", android: false, os: /Windows/.test(ua) ? "Windows" : "Mac" };
  return undefined;
}
export const linkTarget = (href: string) => (href.startsWith("http") ? { target: "_blank", rel: "noopener" } : {});

/** The AirVite app, always offered under the header on Android and computers: logo, why, Install. None on iPhone. */
export function InstallStrip({ target, onInstall }: { target: InstallTarget; onInstall: () => void }) {
  return (
    <div className="flex h-[56px] shrink-0 items-center gap-3 bg-gradient-to-r from-chip-on to-panel px-3">
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-panel text-accent">
        <Logo size={24} />
      </span>
      <span className="m3 min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium leading-5 text-foreground">Get the AirVite app</span>
        <span className="block truncate text-[12px] leading-4 text-chip-on-ink">Faster files, works in the background</span>
      </span>
      <a href={target.href} {...linkTarget(target.href)} onClick={onInstall} className={`${FILLED_BUTTON} shrink-0 !px-4 !py-2`}>
        Install
      </a>
    </div>
  );
}

/** Why the app, in the phones' bottom sheet: what it is, where it comes from, three reasons, Install or Not now. */
function InstallSheet({ target, hostName, apkSize, onClose, onInstall }: { target: InstallTarget; hostName: string; apkSize?: number; onClose: () => void; onInstall: () => void }) {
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
        <a
          href={target.href}
          {...linkTarget(target.href)}
          onClick={() => {
            onClose();
            onInstall();
          }}
          className={`${FILLED_BUTTON} w-full !py-3.5 text-center !text-[16px]`}
        >
          Install
        </a>
        <button onClick={onClose} className={`${TEXT_BUTTON} w-full`}>
          Not now
        </button>
      </div>
    </BottomSheet>
  );
}

/** On an Android phone, once Install is tapped: the app is downloading, and how to install it from there. */
export function InstallSteps({ onClose }: { onClose: () => void }) {
  const steps = ["Open the download", "Allow installing from your browser", "Tap Install"];
  return (
    <BottomSheet label="Install AirVite" onClose={onClose}>
      <div className="px-6 text-center">
        <h2 className="text-[22px] font-semibold tracking-tight text-foreground">Install AirVite</h2>
        <p className="pt-1 text-[14px] text-muted">It's downloading. Then:</p>
      </div>
      <ol className="flex flex-col gap-4 px-8 pb-2 pt-6">
        {steps.map((step, i) => (
          <li key={step} className="flex items-center gap-4 text-[15px] text-foreground">
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-chip-on text-[15px] font-semibold text-chip-on-ink">
              {i + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
      <div className="flex flex-col px-6 pb-2 pt-5">
        <button onClick={onClose} className={`${FILLED_BUTTON} w-full !py-3.5 !text-[16px]`}>
          Got it
        </button>
      </div>
    </BottomSheet>
  );
}
