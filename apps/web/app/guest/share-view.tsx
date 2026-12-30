"use client";

// A share link opened in the browser (viewer mode, guest contract "Share links"): no chat, only what the sender picked —
// their words and files — drawn with the app's own pieces (album tiles and page, the photo/video viewer, the file
// viewers, the song player, the pill toast). The files stay on the sender's device and are sealed on the wire with this
// connection's file key (encrypted + authenticated, nothing signed): each is read and opened here before it shows,
// except videos and songs, which play while they download (stream.ts), as on the guest page.

import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { GRID_THUMB_PX, GUEST_PLAIN_MIN_BYTES, MAX_DEVICE_NAME_LENGTH, bubbleThumbPx, previewKind, type Message } from "@landrop/protocol";
import { AlbumView, Tile, type AlbumTileData } from "../album";
import { AudioPage } from "../audio-card";
import { MediaViewer, type MediaItem } from "../media-viewer";
import { CantShowSheet, FileViewer, canOpenFile } from "../file-viewer";
import { DocPage, movingName, stoppedTileBlur } from "../bubble";
import { isHeic } from "../heic";
import { AvatarPhotos, CopyIcon, FILLED_BUTTON, ICON_BUTTON, Logo, SaveIcon, TEXT_BUTTON, Toast, copyText, formatBytes, formatDuration, linkify, toastMs, truncateLongText, type ToastNotice } from "../ui";
import { saveWordsAsText } from "../selection";
import { blobCache } from "./blobs";
import { GuestSendError } from "./connection";
import { openStream, streamPlan, type StreamHandle } from "./stream";
import { AUDIO_MAX, Cover, IOS, InstallSteps, KEEP_BYTES, OPEN_MAX, PIXEL, PlainSaveSheet, SAVE, SILENT, SWIPE_MAX, VIEWER_PX, canStream, download, installTarget, useBackGuard, useHostFace } from "./guest-app";
import { AppCard, OfflineCard, PAGE, SURFACE, SaveAllBar, ShareHero, mosaic, rise } from "./share-parts";
import type { GuestConnection, ShareFile } from "./types";

/** The seed AvatarPhotos knows as the host (useHostFace). */
const HOST = "host";
/** Photos and videos drawn on the page; the rest open with "+N" on the last, in the album page. */
const SHOWN = 12;

/** The shared text's file: "Shared by Sam 2026-12-29.txt", only letters, digits, spaces, dots, dashes and underscores. */
export function textFileName(host: string, at: number): string {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, "0");
  const who = host.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").replace(/^[ .]+|[ .]+$/g, "").slice(0, 60);
  return `Shared by ${who || "AirVite"} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.txt`;
}

/** The note's small actions, beside who it's from. */
const NOTE_ACTION = "flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[13px] font-medium text-chip-on-ink transition-all hover:bg-hover active:scale-[0.97]";

/** "Ends in 23 h", "Ends in 40 min", "Ends in 3 days", or "Until stopped". */
export function endsLabel(until: number | null, now: number): string {
  if (until === null) return "Until stopped";
  const ms = Math.max(0, until - now);
  if (ms < 3_600_000) return `Ends in ${Math.max(1, Math.ceil(ms / 60_000))} min`;
  if (ms < 48 * 3_600_000) return `Ends in ${Math.round(ms / 3_600_000)} h`;
  return `Ends in ${Math.round(ms / 86_400_000)} days`;
}

const isPicture = (f: ShareFile) => {
  const kind = previewKind({ mimeType: f.mime, size: f.size });
  return kind === "image" || kind === "video";
};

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
  const { messages, byId, fileOf } = useMemo(() => {
    const list = files.map((f) => asMessage(f, hostName));
    return { messages: list, byId: new Map(list.map((m) => [m.id, m])), fileOf: new Map(files.map((f) => [f.id, f])) };
  }, [files, hostName]);
  const pictures = useMemo(() => messages.filter((m) => isPicture(fileOf.get(m.id)!)), [messages, fileOf]);
  const others = useMemo(() => files.filter((f) => !isPicture(f)), [files]);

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
  const tileOf = (m: Message): AlbumTileData => {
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
        return small(id, GRID_THUMB_PX, start) ?? (kind === "video" ? PIXEL : "");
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
  const [album, setAlbum] = useState<string>();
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
  if (s.status === "denied") return <Cover title={s.why ?? "This link can't be opened."} detail="Ask the person who shared it for a new link." bad />;
  if (!share && s.waiting) return <Cover title={`Waiting for ${s.waiting} to let you in…`} detail="Keep this page open. It opens as soon as they answer." />;
  if (!share) return <Cover title="Opening the link…" detail="It opens only on the same Wi-Fi as the sender." />;

  cache.pin([reading, listening, viewing]);
  const offline = s.status !== "online";
  const shownPictures = pictures.slice(0, SHOWN);
  const more = pictures.length - SHOWN;
  const live = files.filter((f) => !f.stopped);
  const total = live.reduce((sum, f) => sum + f.size, 0);
  const readingMessage = reading ? byId.get(reading) : undefined;
  const listeningMessage = listening ? byId.get(listening) : undefined;
  const cantShowMessage = cantShow ? byId.get(cantShow) : undefined;
  const plainFile = plainAsk ? fileOf.get(plainAsk) : undefined;
  const shape = mosaic(shownPictures.length, shownPictures[0] && fileOf.get(shownPictures[0].id)?.ratio);
  const textOnly = files.length === 0;
  const join = IOS
    ? () => {
        try {
          conn.join();
        } catch (e) {
          say(e instanceof GuestSendError ? e.message : "Couldn't join. Try again.");
        }
      }
    : undefined;
  // Each section's place in the page's one rising entrance.
  let step = 1;
  const hero = (
    <ShareHero
      hostName={hostName}
      seed={HOST}
      files={files.length ? `${files.length.toLocaleString()} ${files.length === 1 ? "file" : "files"}${live.length ? ` · ${formatBytes(total)}` : ""}` : undefined}
      ends={endsLabel(share.until, now)}
      centered={textOnly}
    />
  );
  const offlineCard = offline && <OfflineCard hostName={hostName} onRetry={() => conn.retry()} />;
  const noteRise = rise(step++);
  const note = share.text && (
    // A note from the sender, shaped like a message that came in: who it's from and what to do with it on top, then
    // the words set for reading.
    <section aria-label={`Message from ${hostName}`} className={`${noteRise.className} rounded-[22px] rounded-tl-md px-4 pb-4 pt-2 text-left sm:px-5 ${SURFACE}`} style={noteRise.style}>
      <div className="flex items-center gap-1">
        <p className="m3 min-w-0 flex-1 truncate text-[13px] font-medium text-muted">Message from {hostName}</p>
        <button onClick={() => copyText(share.text) && say("Copied", true)} className={NOTE_ACTION}>
          <CopyIcon size={16} />
          Copy
        </button>
        <button onClick={() => saveWordsAsText(share.text, Date.now(), textFileName(hostName, Date.now()))} className={NOTE_ACTION}>
          <SaveIcon size={16} />
          Save as .txt
        </button>
      </div>
      <p className="m3 mt-1.5 max-w-[65ch] whitespace-pre-wrap text-[16px] leading-[1.65] select-text [-webkit-user-select:text] [overflow-wrap:anywhere]">
        {linkify(shortText && !allText ? `${shortText}…` : share.text, false, false)}
      </p>
      {shortText && (
        <button onClick={() => setAllText((v) => !v)} className={`${TEXT_BUTTON} -mx-2 mt-1 !px-2 !py-1.5`}>
          {allText ? "Show less" : "Show all"}
        </button>
      )}
    </section>
  );
  const onlyPicture = files.length === 1 && pictures.length === 1 ? files[0] : undefined;
  const picturesRise = rise(step++);
  const picturesSection = shownPictures.length > 0 && (
    <section aria-label="Photos and videos" className={picturesRise.className} style={picturesRise.style}>
      <div className={`grid gap-1 ${shape.grid}`}>
        {shownPictures.map((m, i) => {
          const last = i === shownPictures.length - 1 && more > 0;
          return (
            <div key={m.id} className={`min-w-0 ${i === 0 ? shape.lead : shape.rest}`} style={i === 0 ? shape.style : undefined}>
              <Tile
                tile={tileOf(m)}
                className="size-full overflow-hidden sq-12"
                onOpen={() => (last ? setAlbum(m.id) : openMedia(m))}
                overlay={
                  last ? (
                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/50 text-[26px] font-semibold text-white">+{more.toLocaleString()}</span>
                  ) : undefined
                }
              />
            </div>
          );
        })}
      </div>
      {/* One photo or video alone has no Save all bar: its Save sits under it. */}
      {onlyPicture && !onlyPicture.stopped && (
        <button onClick={() => saveFile(onlyPicture.id)} className={`${TEXT_BUTTON} mt-2 flex items-center gap-2 !px-3`}>
          <SaveIcon size={18} />
          Save · {formatBytes(onlyPicture.size)}
        </button>
      )}
    </section>
  );
  const filesRise = rise(step++);
  const fileRows = others.length > 0 && (
    <ul aria-label="Files" className={`${filesRise.className} flex flex-col rounded-[22px] p-1.5 ${SURFACE}`} style={filesRise.style}>
      {others.map((f) => (
        <li key={f.id} className="flex items-center gap-2 rounded-2xl py-2 pl-2.5 pr-1 transition-colors hover:bg-hover">
          <button
            onClick={() => openFile(byId.get(f.id)!)}
            disabled={f.stopped}
            aria-label={f.stopped ? `${f.name}, stopped` : `Open ${f.name}`}
            className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default"
          >
            <span className={`shrink-0 ${stoppedTileBlur(!!f.stopped)}`}>
              <DocPage name={f.name} className="h-[44px] w-[35px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-medium leading-5 text-foreground">{f.name}</span>
              <span className="block truncate pt-0.5 text-[13px] leading-[18px] text-muted">
                {f.stopped ? "Stopped by the sender" : [formatBytes(f.size), ...(f.seconds ? [formatDuration(f.seconds)] : [])].join(" · ")}
              </span>
            </span>
          </button>
          {!f.stopped && (
            <button onClick={() => saveFile(f.id)} aria-label={`Save ${f.name}`} title="Save" className={ICON_BUTTON}>
              <SaveIcon size={22} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
  const appCard = <AppCard step={step++} hostName={hostName} target={target} onInstall={() => target?.android && setInstallSteps(true)} onJoin={join} />;
  const footRise = rise(step++);
  const foot = (
    <p className={`${footRise.className} px-4 text-center text-[12px] leading-5 text-muted`} style={footRise.style}>
      Sealed end to end: it comes straight from {hostName} over this Wi-Fi, never through the internet.
    </p>
  );

  return (
    <AvatarPhotos.Provider value={hostFace}>
      <div className={`flex h-dvh flex-col text-foreground ${PAGE}`}>
        <main className="min-h-0 flex-1 overflow-y-auto">
          {textOnly ? (
            // Words alone: the sender and their note together in the middle of the screen, nothing stretched.
            <div className="mx-auto flex min-h-full w-full max-w-xl flex-col justify-center gap-6 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(2.5rem,env(safe-area-inset-top))]">
              {hero}
              {offlineCard}
              {note}
              {appCard}
              {foot}
            </div>
          ) : (
            // Files: the sender above them on a phone; on a wide screen, beside them, staying in view as they scroll.
            <div className="mx-auto grid w-full max-w-[1080px] gap-8 px-4 pb-6 pt-[max(2.5rem,env(safe-area-inset-top))] lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)] lg:gap-16 lg:px-10 lg:pt-16">
              <div className="lg:sticky lg:top-16 lg:self-start">{hero}</div>
              <div className="flex min-w-0 flex-col gap-4">
                {offlineCard}
                {note}
                {picturesSection}
                {fileRows}
                <div className="flex flex-col gap-6 pt-4">
                  {appCard}
                  {foot}
                </div>
              </div>
            </div>
          )}
        </main>
        {live.length > 1 && <SaveAllBar total={formatBytes(total)} progress={allProgress} onSave={() => saveMany(files)} />}

        {album && (
          <AlbumView
            title={hostName}
            subtitle={`${pictures.length.toLocaleString()} ${pictures.every((m) => previewKind(m.attachment!) === "image") ? "photos" : "photos and videos"}`}
            tiles={pictures.map(tileOf)}
            startId={album}
            onPick={() => {}}
            onToggle={() => {}}
            onOpenItem={(id) => openMedia(byId.get(id)!)}
            onSave={(ms) => saveMany(ms.flatMap((m) => fileOf.get(m.id) ?? []))}
            onClose={() => setAlbum(undefined)}
          />
        )}
        {viewing && (
          <MediaViewer
            items={pictures.flatMap((m): MediaItem[] => {
              const a = m.attachment!;
              if (a.stopped) return [];
              const kind = previewKind(a) === "video" ? "video" : "image";
              const id = m.id;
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
                    title: hostName,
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
                  title: hostName,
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
            startId={viewing}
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
      className="flex h-dvh flex-col items-center justify-center gap-4 bg-bar px-8 text-center text-foreground"
    >
      <span className="text-accent">
        <Logo size={88} />
      </span>
      <h1 className="max-w-md text-[20px] font-medium">Someone shared a private link with you</h1>
      <p className="max-w-md text-[14px] leading-6 text-muted">Type your name so they know who&rsquo;s asking. It opens once they let you in.</p>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={MAX_DEVICE_NAME_LENGTH}
        autoFocus
        enterKeyHint="go"
        autoComplete="name"
        placeholder="Your name"
        aria-label="Your name"
        className="mt-2 w-full max-w-xs rounded-lg bg-field px-3 py-2.5 text-center text-[16px] outline-none select-text [-webkit-user-select:text]"
      />
      <button type="submit" disabled={!name.trim()} className={`${FILLED_BUTTON} w-full max-w-xs !py-3`}>
        Ask to open
      </button>
      <Toast notice={toast} onGone={onToastGone} />
    </form>
  );
}
