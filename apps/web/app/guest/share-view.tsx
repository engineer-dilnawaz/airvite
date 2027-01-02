"use client";

// A share link opened in the browser (viewer mode, guest contract "Share links"): no chat, only what the sender picked —
// their words and files — drawn with the app's own pieces (album tiles, the photo/video viewer, the file
// viewers, the song player, the pill toast). The files stay on the sender's device and are sealed on the wire with this
// connection's file key (encrypted + authenticated, nothing signed): each is read and opened here before it shows,
// except videos and songs, which play while they download (stream.ts), as on the guest page.

import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { GRID_THUMB_PX, GUEST_PLAIN_MIN_BYTES, MAX_DEVICE_NAME_LENGTH, bubbleThumbPx, previewKind, type Message } from "@landrop/protocol";
import type { AlbumTileData } from "../album";
import { AudioPage } from "../audio-card";
import { MediaViewer, type MediaItem } from "../media-viewer";
import { CantShowSheet, FileViewer, canOpenFile } from "../file-viewer";
import { movingName } from "../bubble";
import { isHeic } from "../heic";
import { AvatarPhotos, CopyIcon, FILLED_BUTTON, SaveIcon, TEXT_BUTTON, Toast, copyText, formatBytes, linkify, toastMs, truncateLongText, type ToastNotice } from "../ui";
import { saveWordsAsText } from "../selection";
import { blobCache } from "./blobs";
import { GuestSendError } from "./connection";
import { openStream, streamPlan, type StreamHandle } from "./stream";
import { AUDIO_MAX, Cover, IOS, InstallSteps, KEEP_BYTES, OPEN_MAX, PIXEL, PlainSaveSheet, SAVE, SILENT, SWIPE_MAX, VIEWER_PX, canStream, download, installTarget, useBackGuard, useHostFace } from "./guest-app";
import { foldersIn, isPicture, shownOf, type ShareFilter } from "./share-folders";
import { FolderBar, ShareItems } from "./share-items";
import { AppCard, Opening, OfflineCard, PAGE, SURFACE, SaveAllButton, ShareHeader, ShareToolbar, TurnedAway, rise, type ShareLayout } from "./share-parts";
import { SplashMark } from "./splash-mark";
import type { GuestConnection, ShareFile } from "./types";

/** The seed AvatarPhotos knows as the host (useHostFace). */
const HOST = "host";
/** The viewer's grid or list, kept on this browser for the next link. */
const LAYOUT_KEY = "airvite.share.layout";

/** The shared text's file: "Shared by Sam 2026-12-29.txt", only letters, digits, spaces, dots, dashes and underscores. */
export function textFileName(host: string, at: number): string {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, "0");
  const who = host.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").replace(/^[ .]+|[ .]+$/g, "").slice(0, 60);
  return `Shared by ${who || "AirVite"} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.txt`;
}

/** Up to this many files are shown as they are, without the toolbar. */
const FEW = 4;
/** The note's small actions, beside who it's from. */
const NOTE_ACTION = "flex shrink-0 items-center min-h-11 gap-1.5 sq-12 px-3 text-[15px] font-medium text-chip-on-ink transition-all hover:bg-hover active:scale-[0.97]";

/** "Ends in 23 h", "Ends in 40 min", "Ends in 3 days", or "Until stopped". */
export function endsLabel(until: number | null, now: number): string {
  if (until === null) return "Until stopped";
  const ms = Math.max(0, until - now);
  if (ms < 3_600_000) return `Ends in ${Math.max(1, Math.ceil(ms / 60_000))} min`;
  if (ms < 48 * 3_600_000) return `Ends in ${Math.round(ms / 3_600_000)} h`;
  return `Ends in ${Math.round(ms / 86_400_000)} days`;
}

/** The page's title: the note's first line, else the one file's name, or how many files ("3 files") or things ("12 items", photos among them). */
export function shareTitle(text: string, files: ShareFile[]): string {
  const first = text.trim().split("\n")[0]?.trim();
  if (first) return first;
  const n = files.length;
  if (!n) return "Nothing in this link now";
  if (n === 1) return files[0]!.name;
  return `${n.toLocaleString()} ${files.some(isPicture) ? "items" : "files"}`;
}

/** The title already says all of the note (one short line), so it isn't repeated in a card under it. */
export const noteIsTitle = (text: string) => !!text.trim() && !text.trim().includes("\n") && text.trim().length <= 80;

/** A share's file as the app's message, so its own tiles and viewers draw it; stopped as the apps draw a stopped stream. */
function asMessage(f: ShareFile, hostName: string): Message {
  return {
    id: f.id,
    chatId: "share",
    senderId: HOST,
    senderName: hostName,
    createdAt: 0,
    attachment: {
      name: f.name,
      size: f.size,
      mimeType: f.mime || "application/octet-stream",
      status: f.stopped ? "live" : "ready",
      ...(f.ratio && { ratio: f.ratio }),
      ...(f.seconds !== undefined && { seconds: f.seconds }),
      ...(f.stopped && { streamed: true as const, stopped: true as const }),
    },
  };
}

export function ShareView({ conn }: { conn: GuestConnection }) {
  const s = useSyncExternalStore(conn.subscribe, conn.state);
  const view = s.view!;
  const share = view.share;
  const hostName = s.host?.name ?? "AirVite";
  useBackGuard();
  const hostFace = useHostFace(s.host);

  useEffect(() => {
    document.title = s.host ? `${s.host.name} · AirVite` : "AirVite";
  }, [s.host]);

  const [toast, setToast] = useState<ToastNotice>();
  const say = (text: string, done = false) => setToast({ text, n: Date.now(), done });
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), toastMs(toast.text));
    return () => clearTimeout(timer);
  }, [toast]);

  // "Ends in …" stays true while the page is open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const files = useMemo(() => share?.files ?? [], [share]);
  // Long shared text opens folded, as long messages do in a chat.
  const shortText = useMemo(() => (share?.text ? truncateLongText(share.text) : undefined), [share?.text]);
  const [allText, setAllText] = useState(false);
  const { byId, fileOf } = useMemo(() => {
    const list = files.map((f) => asMessage(f, hostName));
    return { byId: new Map(list.map((m) => [m.id, m])), fileOf: new Map(files.map((f) => [f.id, f])) };
  }, [files, hostName]);
  // What the page shows of them: the open folder, a kind, or a search.
  const [folderPick, setFolder] = useState("");
  const [filterPick, setFilter] = useState<ShareFilter>("all");
  const [words, setWords] = useState("");
  const shown = useMemo(() => shownOf(files, folderPick, filterPick, words), [files, folderPick, filterPick, words]);
  // The viewer moves between the photos and videos on the page, not every one in the link.
  const pictures = useMemo(() => shown.media.map((f) => byId.get(f.id)!), [shown, byId]);
  const folderCount = useMemo(() => foldersIn(files, "").length, [files]);
  const itemsTop = useRef<HTMLDivElement>(null);
  /** Whatever is shown next is read from its start, however far down the page was. */
  const fromTheTop = () => {
    const top = itemsTop.current;
    if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ behavior: "instant" });
  };
  const openFolder = (path: string) => {
    setFolder(path);
    setFilter("all");
    setWords("");
    fromTheTop();
  };
  const pickFilter = (f: ShareFilter) => {
    setFilter(f);
    fromTheTop();
  };
  const search = (text: string) => {
    setWords(text);
    fromTheTop();
  };

  // ---- The host's files: sealed on the wire, so each is read and opened here, then shown from a blob: address ----
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [cache] = useState(() => blobCache(KEEP_BYTES, redraw));
  const whole = (id: string, start = true) => cache.get(id, (onProgress) => conn.readFile(id, { onProgress }), start);
  const small = (id: string, px: number, start = true) => cache.get(`${id}@${px}`, () => conn.readFile(id, { px }), start);

  // Videos and songs that stream: one MediaSource each while played; one that failed is read whole from then on.
  const streams = useRef(new Map<string, { handle: StreamHandle; video: boolean }>());
  const [failedStreams] = useState(() => new Set<string>());
  const [, streamFailed] = useReducer((n: number) => n + 1, 0);
  const streamsOf = (m: Message) => {
    const a = m.attachment!;
    return !failedStreams.has(m.id) && canStream(a.name, a.mimeType, a.size, a.seconds, a.stopped);
  };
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
        failedStreams.add(id);
        streamFailed();
        if (a.size > (video ? OPEN_MAX : AUDIO_MAX)) say(played ? `Couldn't play the rest of ${a.name}. Save it to watch it all.` : `Couldn't play ${a.name} here. Save it instead.`);
      },
    });
    streams.current.set(id, { handle, video });
    return handle.url;
  };

  /** A tile's pictures, read only when it's drawn: a photo's or video's small picture (never a video itself). */
  const tileOf = (m: Message, large: boolean): AlbumTileData => {
    const a = m.attachment!;
    const id = m.id;
    const kind = previewKind(a) === "video" ? "video" : "image";
    const start = !a.stopped;
    return {
      message: m,
      kind,
      local: false,
      own: false,
      senderName: hostName,
      get src() {
        if (kind === "video") return whole(id, false) ?? "";
        const noSmall = cache.failed(`${id}@${GRID_THUMB_PX}`);
        return whole(id, start && (movingName(a) || noSmall)) ?? small(id, bubbleThumbPx(a.ratio), false) ?? small(id, GRID_THUMB_PX, false) ?? "";
      },
      get thumb() {
        return (large ? small(id, VIEWER_PX, start) : undefined) ?? small(id, GRID_THUMB_PX, start) ?? (kind === "video" ? PIXEL : "");
      },
    };
  };

  // ---- Saving: read, opened and saved here, one file at a time, saying how far it's got ----
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const queued = useRef(new Set<string>());
  /** Save all's place: which file of how many, and how far into it; shown in the bar rather than the toast. */
  const [allProgress, setAllProgress] = useState<{ i: number; n: number; pct: number }>();
  const [plainAsk, setPlainAsk] = useState<string>();
  const readAndSave = async (f: ShareFile, prefix: string, onPct?: (pct: number) => void) => {
    const ready = whole(f.id, false);
    if (ready) return download(ready, f.name);
    let shown = -1;
    if (!onPct) say(`${prefix}Saving ${f.name}…`);
    const blob = await conn.readFile(f.id, {
      onProgress: (bytes) => {
        const pct = Math.floor((bytes / Math.max(1, f.size)) * 10) * 10;
        if (pct !== shown && pct < 100) {
          shown = pct;
          if (onPct) onPct(pct);
          else say(`${prefix}Saving ${f.name}… ${pct}%`);
        }
      },
    });
    const url = URL.createObjectURL(blob);
    download(url, f.name);
    // The browser takes its copy as the download starts; the address goes once it surely has.
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60_000);
  };
  /** Too big for an iPhone to hold while it's opened: asked first, then saved by a one-use plain link. */
  const tooBigHere = (f: ShareFile) => IOS && f.size >= GUEST_PLAIN_MIN_BYTES;
  const saveFile = (id: string) => {
    const f = fileOf.get(id);
    if (!f || f.stopped) return;
    if (tooBigHere(f)) return setPlainAsk(id);
    if (queued.current.has(id)) return;
    queued.current.add(id);
    queue.current = queue.current
      .then(() => readAndSave(f, ""))
      .then(
        () => say(`Saved ${f.name}`, true),
        () => say(`Couldn't save ${f.name}. Try again.`),
      )
      .finally(() => queued.current.delete(id));
  };
  /** Save all (or an album's pick): one after another, never at once; big ones on an iPhone are left to save alone. */
  const saveMany = (list: ShareFile[]) => {
    const live = list.filter((f) => !f.stopped);
    const big = live.filter(tooBigHere);
    const todo = live.filter((f) => !tooBigHere(f));
    if (!live.length) return;
    if (!todo.length) return say("Save the big ones one at a time.");
    // With the Save all bar there (two files or more), how far it's got shows in it; otherwise in the toast.
    const inBar = files.filter((f) => !f.stopped).length > 1;
    let saved = 0;
    queue.current = queue.current
      .then(async () => {
        for (const [i, f] of todo.entries()) {
          const at = { i: i + 1, n: todo.length };
          if (inBar) setAllProgress({ ...at, pct: 0 });
          try {
            await readAndSave(f, todo.length > 1 ? `${i + 1} of ${todo.length} · ` : "", inBar ? (pct) => setAllProgress({ ...at, pct }) : undefined);
            saved++;
          } catch {
            // Said at the end.
          }
        }
      })
      .then(() => {
        setAllProgress(undefined);
        if (big.length) say(`Saved ${saved.toLocaleString()} of ${live.length.toLocaleString()}. Save the big ones one at a time.`);
        else if (saved < todo.length) say(`Saved ${saved.toLocaleString()} of ${todo.length.toLocaleString()}. Try the rest again.`);
        else say(saved === 1 ? `Saved ${todo[0]!.name}` : `Saved all ${saved.toLocaleString()} files`, true);
      });
  };
  const savePlain = (id: string) => {
    setPlainAsk(undefined);
    const f = fileOf.get(id);
    if (!f) return;
    conn
      .plainLink(id)
      .then((path) => {
        download(path, f.name);
        say(`Saving ${f.name}…`, true);
      })
      .catch((e) => say(e instanceof GuestSendError ? e.message : `Couldn't save ${f.name}. Try again.`));
  };
  const saveRef = useRef(saveFile);
  useEffect(() => {
    saveRef.current = saveFile;
  });
  // Every Save link to one of the host's files (viewers, sheets) is caught here, before the browser follows it.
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

  // ---- What's open over the page ----
  const [viewing, setViewing] = useState<string>();
  const [shownId, setShownId] = useState<string>();
  useEffect(() => {
    for (const [id, st] of streams.current) if (st.video && id !== shownId) st.handle.close();
  }, [shownId, viewing]);
  const [reading, setReading] = useState<string>();
  const [listening, setListening] = useState<string>();
  const [cantShow, setCantShow] = useState<string>();
  const [opening, setOpening] = useState<{ id: string; listen: boolean }>();
  const openHost = (id: string, listen: boolean) => {
    if (!whole(id, false)) return setOpening({ id, listen });
    if (listen) setListening(id);
    else setReading(id);
  };
  const openFile = (m: Message) => {
    const a = m.attachment!;
    if (a.stopped) return;
    if (previewKind(a) === "audio") return streamsOf(m) ? setListening(m.id) : a.size > AUDIO_MAX ? setCantShow(m.id) : openHost(m.id, true);
    if (!canOpenFile(a.name, a.mimeType, true) || a.size > OPEN_MAX) return setCantShow(m.id);
    openHost(m.id, false);
  };
  const openMedia = (m: Message) => {
    const a = m.attachment!;
    if (a.stopped) return;
    if (a.size > OPEN_MAX && !streamsOf(m) && previewKind(a) === "video") return setCantShow(m.id);
    setViewing(m.id);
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
    const f = fileOf.get(opening.id);
    const pct = f ? Math.floor((cache.progress(opening.id) / Math.max(1, f.size)) * 10) * 10 : 0;
    if (pct !== openingShown.current) {
      openingShown.current = pct;
      say(`Opening${f ? ` ${f.name}` : ""}… ${pct}%`);
    }
  });

  // ---- The owner edited the link: what's open closes if its file left the share; all of it while asked about again ----
  const lastFiles = useRef(fileOf);
  useEffect(() => {
    const before = lastFiles.current;
    lastFiles.current = fileOf;
    if (before === fileOf) return;
    const gone = (id: string | undefined) => !!id && !fileOf.has(id);
    const shownNow = shownId ?? viewing;
    const removed = [shownNow, reading, listening, cantShow, opening?.id, plainAsk].find(gone);
    if (gone(shownNow)) {
      setViewing(undefined);
      setShownId(undefined);
    }
    if (gone(reading)) setReading(undefined);
    if (gone(listening)) setListening(undefined);
    if (gone(cantShow)) setCantShow(undefined);
    if (gone(opening?.id)) setOpening(undefined);
    if (gone(plainAsk)) setPlainAsk(undefined);
    // Waiting again (the link went private) drops every file without one being removed: no toast then.
    if (removed && share) say(`${before.get(removed)?.name ?? "A file"} was removed`);
  }, [fileOf, share, shownId, viewing, reading, listening, cantShow, opening, plainAsk]);

  // Grid or list: the viewer's last choice on this browser, else grid when most of it is photos and videos.
  const [layoutPick, setLayoutPick] = useState<ShareLayout | null>(() => {
    try {
      const v = localStorage.getItem(LAYOUT_KEY);
      return v === "grid" || v === "list" ? v : null;
    } catch {
      return null;
    }
  });
  const pickLayout = (l: ShareLayout) => {
    setLayoutPick(l);
    try {
      localStorage.setItem(LAYOUT_KEY, l);
    } catch {}
  };
  const target = useMemo(installTarget, []);
  const [installSteps, setInstallSteps] = useState(false);

  // ---- Before the share shows: the name to ask with, waiting, turned away, ended ----
  if (view.private && !view.asked) return <AskName initial={view.name ?? ""} onAsk={(name) => {
    try {
      conn.ask(name);
    } catch (e) {
      say(e instanceof GuestSendError ? e.message : "Couldn't ask. Try again.");
    }
  }} toast={toast} onToastGone={() => setToast(undefined)} />;
  if (s.status === "denied") return <TurnedAway why={s.why} />;
  if (!share && s.waiting) return <Cover title={`Waiting for ${s.waiting} to let you in…`} detail={`${view.name ? `They see you as “${view.name}”. ` : ""}Keep this page open: it opens as soon as they answer.`} />;
  if (!share) return <Opening onRetry={() => conn.retry()} />;

  cache.pin([reading, listening, viewing]);
  const offline = s.status !== "online";
  const live = files.filter((f) => !f.stopped);
  const total = live.reduce((sum, f) => sum + f.size, 0);
  const readingMessage = reading ? byId.get(reading) : undefined;
  const listeningMessage = listening ? byId.get(listening) : undefined;
  const cantShowMessage = cantShow ? byId.get(cantShow) : undefined;
  const plainFile = plainAsk ? fileOf.get(plainAsk) : undefined;
  const join = IOS
    ? () => {
        try {
          conn.join();
        } catch (e) {
          say(e instanceof GuestSendError ? e.message : "Couldn't join. Try again.");
        }
      }
    : undefined;

  const layout = layoutPick ?? (shown.counts.media * 2 > shown.counts.all ? "grid" : "list");
  const open = (f: ShareFile) => (isPicture(f) ? openMedia(byId.get(f.id)!) : openFile(byId.get(f.id)!));

  // The note in its card, unless the title already says all of it.
  const noteCard = !!share.text.trim() && !noteIsTitle(share.text);
  const copyNote = () => copyText(share.text) && say("Copied", true);
  const saveAll =
    live.length > 1 ? (
      <SaveAllButton label={`Save all · ${formatBytes(total)}`} progress={allProgress} onSave={() => saveMany(files)} />
    ) : live.length === 1 ? (
      <SaveAllButton label={`Save · ${formatBytes(live[0]!.size)}`} onSave={() => saveFile(live[0]!.id)} />
    ) : !files.length && !noteCard && share.text.trim() ? (
      // Words alone in the title: Copy takes Save all's place.
      <button onClick={copyNote} className={`${FILLED_BUTTON} flex w-full items-center justify-center gap-2 !sq-16 !bg-[#04785a] !px-6 !py-4 !text-[16px] !font-medium sm:w-auto sm:shrink-0`}>
        <CopyIcon size={20} />
        Copy
      </button>
    ) : undefined;
  // A note with its own card isn't said twice: the title is then what came with it.
  const title = !noteCard ? shareTitle(share.text, files) : files.length ? shareTitle("", files) : "A message for you";
  const facts = [
    `From ${hostName}`,
    ...(!noteCard && share.text.trim() && files.length ? [files.length === 1 ? "1 file" : shareTitle("", files)] : []),
    ...(folderCount ? [`${folderCount.toLocaleString()} ${folderCount === 1 ? "folder" : "folders"}`] : []),
    ...(live.length ? [formatBytes(total)] : []),
    endsLabel(share.until, now),
  ];
  const noteRise = rise(1);
  const note = noteCard && (
    <section aria-label={`Message from ${hostName}`} className={`${noteRise.className} sq-28 px-4 pb-6 pt-4 sm:px-7 ${SURFACE}`} style={noteRise.style}>
      <div className="flex items-center gap-1">
        <p className="m3 min-w-0 flex-1 truncate text-[18px] font-medium">Message</p>
        <button onClick={copyNote} className={NOTE_ACTION}>
          <CopyIcon size={16} />
          Copy
        </button>
        <button onClick={() => saveWordsAsText(share.text, Date.now(), textFileName(hostName, Date.now()))} aria-label="Save as .txt" className={NOTE_ACTION}>
          <SaveIcon size={16} />
          <span>Save<span className="max-sm:hidden"> as .txt</span></span>
        </button>
      </div>
      <p className="m3 mt-2 max-w-[72ch] whitespace-pre-wrap text-[16px] !leading-[1.6] !tracking-normal select-text [-webkit-user-select:text] [overflow-wrap:anywhere]">
        {linkify(shortText && !allText ? `${shortText}…` : share.text, false, false)}
      </p>
      {shortText && (
        <button onClick={() => setAllText((v) => !v)} className={`${TEXT_BUTTON} -mx-2 mt-1 !px-2 !py-1.5`}>
          {allText ? "Show less" : "Show all"}
        </button>
      )}
    </section>
  );
  const itemsRise = rise(2);
  const inFolder = shown.scope.filter((f) => !f.stopped);
  const items = files.length > 0 && (
    <div ref={itemsTop} aria-label="Shared files" role="region" className={`${itemsRise.className} flex scroll-mt-4 flex-col gap-3`} style={itemsRise.style}>
      {shown.folder && (
        <FolderBar
          key={shown.folder}
          path={shown.folder}
          files={shown.scope}
          onFolder={openFolder}
          save={inFolder.length > 0 && <SaveAllButton label="Save folder" progress={allProgress} onSave={() => saveMany(inFolder)} />}
        />
      )}
      {/* A few things need no search, kinds or views. */}
      {files.length > FEW && <ShareToolbar counts={shown.counts} filter={shown.filter} onFilter={pickFilter} layout={layout} onLayout={pickLayout} words={words} onWords={search} />}
      {words.trim() && !shown.media.length && !shown.others.length ? (
        <div role="status" className={`flex flex-col items-center gap-2 sq-28 px-6 py-12 text-center ${SURFACE}`}>
          <p className="text-[20px] font-medium [overflow-wrap:anywhere]">Nothing named “{words.trim()}”</p>
          <button onClick={() => setWords("")} className={TEXT_BUTTON}>Clear the search</button>
        </div>
      ) : (
        <ShareItems
          shown={shown}
          only={files.length === 1}
          layout={files.length <= FEW ? "grid" : layout}
          flat={shown.filter !== "all" || !!words.trim()}
          acts={{ open, save: (f) => saveFile(f.id), thumb: (f) => small(f.id, GRID_THUMB_PX), tile: (f, large) => tileOf(byId.get(f.id)!, large) }}
          onFolder={openFolder}
        />
      )}
    </div>
  );

  return (
    <AvatarPhotos.Provider value={hostFace}>
      <div className={`min-h-dvh text-foreground ${PAGE}`}>
        <main className="mx-auto flex w-full max-w-[1120px] flex-col gap-3.5 px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-7 sm:pt-8">
          <ShareHeader hostName={hostName} seed={HOST} title={title} facts={facts} action={saveAll} />
          {offline && <OfflineCard hostName={hostName} onRetry={() => conn.retry()} />}
          {note}
          {items}
          <footer className={`${rise(3).className} flex flex-col items-center gap-3 pt-4`} style={rise(3).style}>
            <p className="sq-12 bg-[#0b1013] px-4 py-1.5 text-center text-[14px] leading-5 text-[#a5b3b6]">Comes straight from {hostName} over this Wi‑Fi, encrypted end to end</p>
            <AppCard hostName={hostName} target={target} onInstall={() => target?.android && setInstallSteps(true)} onJoin={join} />
          </footer>
        </main>
        {viewing && (
          <MediaViewer
            // An edit that changes the photos and videos starts it again on the one on screen, so it stays put.
            key={pictures.map((m) => m.id).join()}
            items={pictures.flatMap((m): MediaItem[] => {
              const a = m.attachment!;
              if (a.stopped) return [];
              const kind = previewKind(a) === "video" ? "video" : "image";
              const id = m.id;
              const about = formatBytes(a.size);
              const still = () => small(id, bubbleThumbPx(a.ratio), false) ?? small(id, GRID_THUMB_PX, false);
              // Getters, so each is read only when the viewer draws it.
              const thumb = () => small(id, GRID_THUMB_PX) ?? PIXEL;
              // A video that streams plays only while it's the one on screen (one MediaSource), its still either side;
              // one too big to open whose stream failed shows its still alone (Save still saves it).
              const streamed = kind === "video" && streamsOf(m);
              if (streamed || (kind === "video" && a.size > OPEN_MAX)) {
                const on = () => streamed && id === shownId;
                return [
                  {
                    id,
                    name: a.name,
                    get kind() {
                      return on() ? "video" : "image";
                    },
                    get src() {
                      return on() ? streamUrl(m) : (still() ?? "");
                    },
                    get thumb() {
                      return thumb();
                    },
                    download: SAVE + id,
                    title: a.name,
                    note: about,
                    size: a.size,
                  },
                ];
              }
              // Read whole only when drawn; a big video only when it's the one opened.
              if (kind === "video" && a.size > SWIPE_MAX && id !== viewing) return [];
              // A HEIC photo, which Chrome can't draw: the host's largest JPEG of it, else a smaller one.
              const heic = isHeic(a.mimeType, a.name);
              return [
                {
                  id,
                  name: a.name,
                  download: SAVE + id,
                  title: a.name,
                  note: about,
                  size: a.size,
                  get thumb() {
                    return thumb();
                  },
                  get kind() {
                    return kind === "video" && !whole(id, false) ? "image" : kind;
                  },
                  get src() {
                    if (heic) return (cache.failed(`${id}@${VIEWER_PX}`) ? undefined : small(id, VIEWER_PX)) ?? still() ?? PIXEL;
                    return whole(id) ?? still() ?? "";
                  },
                },
              ];
            })}
            startId={shownId ?? viewing}
            onShow={setShownId}
            onClose={() => {
              setViewing(undefined);
              setShownId(undefined);
            }}
          />
        )}
        {listeningMessage?.attachment && (
          <AudioPage
            id={listeningMessage.id}
            name={listeningMessage.attachment.name}
            src={streamsOf(listeningMessage) ? streamUrl(listeningMessage) : (whole(listeningMessage.id, false) ?? SILENT)}
            seconds={listeningMessage.attachment.seconds}
            size={listeningMessage.attachment.size}
            from={hostName}
            when="Shared with you"
            onClose={() => setListening(undefined)}
            onError={() => {
              setListening(undefined);
              // Its stream failed: read whole and played, where it's small enough.
              if (failedStreams.has(listeningMessage.id) && listeningMessage.attachment!.size <= AUDIO_MAX) openHost(listeningMessage.id, true);
              else setCantShow(listeningMessage.id);
            }}
          />
        )}
        {readingMessage?.attachment && (
          <FileViewer
            name={readingMessage.attachment.name}
            mimeType={readingMessage.attachment.mimeType}
            title={hostName}
            size={readingMessage.attachment.size}
            src={whole(readingMessage.id, false) ?? ""}
            download={SAVE + readingMessage.id}
            onClose={() => setReading(undefined)}
          />
        )}
        {cantShowMessage?.attachment && <CantShowSheet name={cantShowMessage.attachment.name} download={SAVE + cantShowMessage.id} onClose={() => setCantShow(undefined)} />}
        {plainFile && <PlainSaveSheet name={plainFile.name} size={plainFile.size} onSave={() => savePlain(plainFile.id)} onClose={() => setPlainAsk(undefined)} />}
        {installSteps && <InstallSteps onClose={() => setInstallSteps(false)} />}
        <Toast notice={toast} onGone={() => setToast(undefined)} />
      </div>
    </AvatarPhotos.Provider>
  );
}

/** A private link, before connecting: the viewer's name, which the sender sees when asked to let them in. */
function AskName({ initial, onAsk, toast, onToastGone }: { initial: string; onAsk: (name: string) => void; toast?: ToastNotice; onToastGone: () => void }) {
  const [name, setName] = useState(initial);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onAsk(name);
      }}
      className="share-page flex min-h-dvh flex-col items-center justify-center px-3 py-8 text-center text-foreground"
    >
      <div className={`sq-28 flex w-full max-w-[460px] flex-col items-center gap-4 p-6 sm:p-8 ${SURFACE}`}>
      <SplashMark />
      <h1 className="mt-3 text-[30px] font-medium leading-[1.12] tracking-[-0.03em]">Someone shared a private link with you</h1>
      <p className="text-[16px] leading-6 text-[#a5b3b6]">Type your name so they know who&rsquo;s asking. It opens once they let you in.</p>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={MAX_DEVICE_NAME_LENGTH}
        autoFocus
        enterKeyHint="go"
        autoComplete="name"
        placeholder="Your name"
        aria-label="Your name"
        className="mt-2 w-full sq-16 bg-field px-4 py-4 text-center text-[16px] outline-none select-text [-webkit-user-select:text]"
      />
      <button type="submit" disabled={!name.trim()} className={`${FILLED_BUTTON} w-full !sq-16 !bg-[#04785a] !py-4 !text-[16px]`}>
        Ask to open
      </button>
      </div>
      <Toast notice={toast} onGone={onToastGone} />
    </form>
  );
}
