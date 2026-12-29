// A host's video or song played on the guest page while it downloads, still encrypted end to end: the page reads the
// file a window at a time (conn.readRange: whole sealed 64 KB chunks, opened here) and feeds the opened bytes to Media
// Source Extensions (MediaSource; ManagedMediaSource on iPhone, Safari 17.1+). Nothing plain ever crosses the Wi-Fi:
// MSE is what lets a plain-http page with no Service Worker play bytes it decrypted itself.
//
// MP4 and QuickTime (what phones record) aren't fragmented, which MSE needs: mp4box.js (BSD-3-Clause, GPAC) remuxes
// them to fragmented MP4 as they arrive, reading the end first when the index (moov) is there. MP3 and AAC (ADTS) and
// WebM go to MSE as they are. Anything else, or anything that fails before it plays, falls back to today's
// unlock-then-play (guest-app.tsx), with that path's size limits.
//
// Memory stays bounded: one window is in flight at a time, the read-ahead stops AHEAD_S seconds past the playhead, and
// what's more than BEHIND_S seconds behind it is removed from the SourceBuffer. Seeking outside what's buffered reads
// from where that time is (mp4: the sample table says; MP3/AAC: estimated by bitrate; WebM: from the start again).

import { createFile, MP4BoxBuffer, type ISOFile, type Movie } from "mp4box";

/** Plaintext bytes [start, end] of the file. */
export type Reader = (start: number, end: number, signal: AbortSignal) => Promise<Uint8Array>;
export type StreamPlan = { kind: "mp4" } | { kind: "direct"; type: string; seekable: boolean };

/** Bytes read at a time: whole 64 KB chunks, a megabyte. */
export const WINDOW = 16 * 64 * 1024;
/** Read no further ahead of the playhead than this. */
const AHEAD_S = 60;
/** What's this far behind the playhead is let go. */
const BEHIND_S = 30;
/** A wait for the player to move on (timeupdate, seeking) never lasts longer than this. */
const NAP_MS = 1000;

type MseClass = typeof MediaSource;
/** MediaSource where there is one (Chrome, desktop Safari, iPad); ManagedMediaSource on iPhone. */
function mse(): { ctor: MseClass; managed: boolean } | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { MediaSource?: MseClass; ManagedMediaSource?: MseClass };
  if (w.MediaSource) return { ctor: w.MediaSource, managed: false };
  if (w.ManagedMediaSource) return { ctor: w.ManagedMediaSource, managed: true };
  return undefined;
}

function browserSupports(): ((type: string) => boolean) | undefined {
  const found = mse();
  return found && ((type) => found.ctor.isTypeSupported(type));
}

/**
 * How a file of this type streams in this browser, or null when it can't (no MSE, or a type MSE doesn't take): then it's
 * unlocked whole first, as before. `supports`: MSE's own isTypeSupported (passed in by tests).
 */
export function streamPlan(mime: string, supports: ((type: string) => boolean) | undefined = browserSupports()): StreamPlan | null {
  if (!supports) return null;
  const t = mime.toLowerCase().split(";")[0]!.trim();
  // The codecs are known once its index is read; these say the browser takes fragmented MP4 at all.
  if (["video/mp4", "video/quicktime"].includes(t)) return supports('video/mp4; codecs="avc1.42E01E"') ? { kind: "mp4" } : null;
  if (["audio/mp4", "audio/x-m4a", "audio/m4a"].includes(t)) return supports('audio/mp4; codecs="mp4a.40.2"') ? { kind: "mp4" } : null;
  if (t === "audio/mpeg" || t === "audio/mp3") return supports("audio/mpeg") ? { kind: "direct", type: "audio/mpeg", seekable: true } : null;
  if (t === "audio/aac") return supports("audio/aac") ? { kind: "direct", type: "audio/aac", seekable: true } : null;
  if (t === "video/webm" || t === "audio/webm") return supports(t) ? { kind: "direct", type: t, seekable: false } : null;
  return null;
}

/**
 * Non-fragmented MP4/QuickTime in, fragmented MP4 out, as the bytes arrive (mp4box.js): `init` once its index is read
 * (the MIME type with its codecs, the init segment, its length in seconds), then `segment` for each run of samples.
 * `push` takes bytes from file offset `at` and says which offset it wants next (the end first, when the index is there).
 */
export class Remux {
  private readonly file: ISOFile;
  private tracks = new Set<number>();
  private done = new Set<number>();
  ready = false;

  constructor(private readonly out: { init(mime: string, data: Uint8Array, seconds: number): void; segment(data: Uint8Array): void; error(e: Error): void }) {
    this.file = createFile();
    this.file.onError = (_module: string, message: string) => out.error(new Error(message));
    this.file.onReady = (info: Movie) => this.started(info);
    this.file.onSegment = (id: number, _user: unknown, buffer: ArrayBuffer, next: number, last: boolean) => {
      this.out.segment(new Uint8Array(buffer));
      this.file.releaseUsedSamples(id, next);
      if (last) this.done.add(id);
    };
  }

  private started(info: Movie) {
    // The first picture track and the first sound track; others (a second angle, a commentary) are left out.
    const picked = [info.videoTracks[0], info.audioTracks[0]].filter((t) => !!t);
    if (!picked.length) return this.out.error(new Error("Nothing to play in it"));
    // mp4box takes one samples-per-segment for every track and refuses a track asking another (leaving it out of the
    // init segment, which MSE then rejects for missing the sound its type names): about two seconds of a 30 fps video
    // (and its sound alongside), or four of AAC alone.
    const nbSamples = info.videoTracks.length ? 60 : 200;
    for (const t of picked) {
      this.tracks.add(t.id);
      this.file.setSegmentOptions(t.id, undefined, { nbSamples });
    }
    const init = this.file.initializeSegmentation();
    const kind = info.videoTracks.length ? "video" : "audio";
    const seconds = info.duration && info.timescale ? info.duration / info.timescale : info.fragment_duration ? info.fragment_duration.num / info.fragment_duration.den : NaN;
    this.ready = true;
    this.out.init(`${kind}/mp4; codecs="${picked.map((t) => t.codec).join(",")}"`, new Uint8Array(init.buffer), seconds);
    this.file.start();
  }

  push(bytes: Uint8Array, at: number): number | undefined {
    const copy = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
    const next = this.file.appendBuffer(MP4BoxBuffer.fromArrayBuffer(copy, at));
    return typeof next === "number" ? next : undefined;
  }

  /** Every track's last segment is out. */
  get finished(): boolean {
    return this.tracks.size > 0 && [...this.tracks].every((id) => this.done.has(id));
  }

  /** The file offset to read from to play from `seconds` (its nearest key frame before). */
  seek(seconds: number): number {
    this.done.clear();
    return this.file.seek(seconds, true).offset;
  }
}

// ---------- the player side ----------

interface Live {
  adopt(el: HTMLMediaElement): void;
}
/** Streams by their address, while they last: the media element one is set on is found as its src is set. */
const live = new Map<string, Live>();
let hooked = false;

/**
 * Learns which <video>/<audio> a stream's address is set on: React sets `src` as an attribute, the app's shared audio
 * player as a property, so both are watched (this page only: stream.ts is imported by the guest page alone). On iPhone
 * the element must also not offer AirPlay (`disableRemotePlayback`) before its source is set, or a ManagedMediaSource
 * never opens.
 */
function hook() {
  if (hooked || typeof HTMLMediaElement === "undefined") return;
  hooked = true;
  const proto = HTMLMediaElement.prototype;
  const adopt = (el: HTMLMediaElement, value: unknown) => live.get(String(value).split("#")[0]!)?.adopt(el);
  const src = Object.getOwnPropertyDescriptor(proto, "src");
  if (src?.set) {
    Object.defineProperty(proto, "src", {
      ...src,
      set(this: HTMLMediaElement, value: string) {
        adopt(this, value);
        src.set!.call(this, value);
      },
    });
  }
  const setAttribute = Element.prototype.setAttribute;
  proto.setAttribute = function (this: HTMLMediaElement, name: string, value: string) {
    if (name.toLowerCase() === "src") adopt(this, value);
    return setAttribute.call(this, name, value);
  };
}

export interface StreamHandle {
  url: string;
  /** Detached, failed or closed: a new one is made to play it again. */
  closed: boolean;
  close(): void;
}

/**
 * A MediaSource address to set on a <video> or <audio>: nothing is read until an element opens it. `onEnd(failed)`:
 * it's done with (the element let it go, or it failed, `played` saying whether anything played first).
 */
export function openStream(opts: { size: number; seconds?: number; plan: StreamPlan; read: Reader; onEnd(failed: boolean, played: boolean): void }): StreamHandle {
  const found = mse();
  if (!found) throw new Error("No Media Source here");
  hook();
  const { size, plan, read } = opts;
  const ms = new found.ctor();
  const url = URL.createObjectURL(ms);
  let el: HTMLMediaElement | undefined;
  let sb: SourceBuffer | undefined;
  let remux: Remux | undefined;
  let closed = false;
  let played = false;
  let pos = 0;
  /** Bumped by a seek that needs other bytes: reads begun before it are thrown away. */
  let generation = 0;
  let reading: AbortController | undefined;
  const ops: Array<{ append: Uint8Array } | { remove: [number, number] }> = [];
  /** An append the browser refused for room: it waits for the playhead to move on and what's behind to go. */
  let full = false;
  let waker: (() => void) | undefined;
  const wake = () => {
    const w = waker;
    waker = undefined;
    w?.();
  };
  const nap = () => new Promise<void>((r) => ((waker = r), setTimeout(wake, NAP_MS)));

  const handle: StreamHandle = {
    url,
    closed: false,
    close() {
      const media = el;
      end(false);
      // Let go of what the element buffered too, unless it's moved on to something else.
      if (media && media.getAttribute("src")?.split("#")[0] === url) {
        media.removeAttribute("src");
        media.load();
      }
    },
  };
  function end(failed: boolean) {
    if (closed) return;
    closed = handle.closed = true;
    live.delete(url);
    reading?.abort();
    ops.length = 0;
    wake();
    URL.revokeObjectURL(url);
    if (el) for (const [type, fn] of listeners) el.removeEventListener(type, fn);
    opts.onEnd(failed, played);
  }

  const buffered = (t: number) => {
    const b = sb?.buffered;
    if (!b) return undefined;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.1 && t < b.end(i)) return b.end(i);
    return undefined;
  };
  const wantMore = () => {
    if (full || (found.managed && (ms as unknown as { streaming?: boolean }).streaming === false)) return false;
    if (!el || !sb) return true;
    const ahead = buffered(el.currentTime);
    return ahead === undefined || ahead - el.currentTime < AHEAD_S;
  };

  /** Appends and removals, one at a time, as the SourceBuffer finishes each. */
  const run = () => {
    if (closed || !sb || sb.updating || ms.readyState === "closed") return;
    const op = ops.shift();
    if (!op) return wake();
    try {
      if ("append" in op) sb.appendBuffer(op.append as BufferSource);
      else sb.remove(op.remove[0], op.remove[1]);
    } catch (e) {
      if (e instanceof DOMException && e.name === "QuotaExceededError" && "append" in op) {
        ops.unshift(op);
        full = true;
        trim(2);
        return;
      }
      end(true);
    }
  };
  /** What's more than `keep` seconds behind the playhead goes. */
  const trim = (keep = BEHIND_S) => {
    const b = sb?.buffered;
    if (!el || !b?.length) return;
    const to = el.currentTime - keep;
    if (to > b.start(0) + 1 && !ops.some((o) => "remove" in o)) ops.unshift({ remove: [0, to] });
    run();
  };
  const drained = async () => {
    while (!closed && (ops.length || sb?.updating)) await nap();
  };
  const addBuffer = (type: string) => {
    sb = ms.addSourceBuffer(type);
    // MP3/AAC carry no times of their own: they're laid end to end, from where a seek says.
    if (plan.kind === "direct" && plan.seekable) sb.mode = "sequence";
    sb.addEventListener("updateend", () => {
      if (full && sb && el && (buffered(el.currentTime) ?? 0) - el.currentTime < AHEAD_S) full = false;
      run();
    });
    sb.addEventListener("error", () => end(true));
  };
  const length = () => (Number.isFinite(ms.duration) && ms.duration > 0 ? ms.duration : opts.seconds);

  const listeners: Array<[string, () => void]> = [
    ["timeupdate", () => (trim(), wake())],
    ["playing", () => ((played = true), wake())],
    ["seeking", () => seeked()],
    ["error", () => end(true)],
  ];
  /** Played from a time that isn't buffered: read from where it is. */
  function seeked() {
    if (!el || closed) return;
    const t = el.currentTime;
    if (buffered(t) !== undefined) return wake();
    generation++;
    reading?.abort();
    ops.length = 0;
    full = false;
    try {
      if (sb && ms.readyState === "open") sb.abort();
    } catch {}
    if (remux) pos = remux.ready ? remux.seek(t) : pos;
    else if (plan.kind === "direct" && plan.seekable && length()) {
      // A steady bitrate is assumed: the parser finds the next frame from any byte.
      const chunk = 64 * 1024;
      pos = Math.min(size - 1, Math.floor((size * t) / length()! / chunk) * chunk);
      try {
        if (sb) sb.timestampOffset = (pos / size) * length()!;
      } catch {}
    } else pos = 0;
    wake();
  }

  live.set(url, {
    adopt(media) {
      if (el === media) return;
      if (found.managed) media.disableRemotePlayback = true;
      if (el) for (const [type, fn] of listeners) el.removeEventListener(type, fn);
      el = media;
      for (const [type, fn] of listeners) el.addEventListener(type, fn);
    },
  });

  ms.addEventListener("sourceclose", () => end(false));
  if (found.managed) ms.addEventListener("startstreaming", wake);
  ms.addEventListener("sourceopen", () => void pump(), { once: true });

  async function pump() {
    try {
      if (plan.kind === "mp4") {
        remux = new Remux({
          init: (type, data, seconds) => {
            if (!found!.ctor.isTypeSupported(type)) throw new Error(`Can't play ${type} here`);
            if (Number.isFinite(seconds) && seconds > 0) ms.duration = seconds;
            addBuffer(type);
            ops.push({ append: data });
          },
          segment: (data) => ops.push({ append: data }),
          error: () => end(true),
        });
      } else {
        addBuffer(plan.type);
        if (opts.seconds) ms.duration = opts.seconds;
      }
      while (!closed) {
        const atEnd = remux ? remux.finished || pos >= size : pos >= size;
        if (atEnd || !wantMore()) {
          if (atEnd) {
            await drained();
            if (closed) return;
            if (ms.readyState === "open" && sb && !sb.updating && !ops.length) ms.endOfStream();
          }
          await nap();
          continue;
        }
        const at = pos;
        const to = Math.min(size, at + WINDOW) - 1;
        const was = generation;
        reading = new AbortController();
        let bytes: Uint8Array;
        try {
          bytes = await read(at, to, reading.signal);
        } catch (e) {
          if (closed || was !== generation) continue;
          throw e;
        }
        if (closed) return;
        if (was !== generation) continue;
        pos = to + 1;
        if (remux) {
          const next = remux.push(bytes, at);
          if (next !== undefined && next !== pos) pos = next;
        } else ops.push({ append: bytes });
        run();
        // One window at a time: the next is read once this one is in.
        await drained();
      }
    } catch {
      end(true);
    }
  }
  return handle;
}
