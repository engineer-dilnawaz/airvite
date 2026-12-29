"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Setting4 } from "iconsax-react";
import { createPortal } from "react-dom";
import type { DevIssue, DevShot, DevState } from "./host-update";
import { AlertIcon, BackIcon, CloseIcon, FILLED_BUTTON, ImageIcon, NewChatIcon, RestartIcon, SearchIcon, TEXT_BUTTON, Toast, VideoIcon, toastMs, useEscape, type ToastNotice } from "./ui";

const MAX_SHOTS = 6;
const VIDEO_TYPE = "video/mp4;codecs=avc1";
/**
 * Half a minute at this rate came to about 1.4 MB for a busy window, under the 2 MB the website takes: sharp enough to
 * read the window's words, where a whole minute at a fifth of the rate came out blocky. A recording that still nears the
 * limit stops there.
 */
const RECORD_SECONDS = 30;
const RECORD_BITS = 900_000;
const RECORD_MAX_BYTES = 1_800_000;
const FRAME_MS = 100;
const BULLET = "• ";
const REPO_TREE = "https://github.com/engineer-dilnawaz/airvite/tree/dev-issues/";

type Dev = NonNullable<NonNullable<Window["landrop"]>["dev"]>;

/**
 * Records the window as an MP4 from its own pictures, ten a second, until stopped or half a minute is up. The host app
 * takes each picture, so no screen-recording permission is needed. Undefined if no picture came.
 */
function recordWindow(dev: Dev, onSeconds: (seconds: number) => void) {
  let stopped = false;
  const done = (async () => {
    const canvas = document.createElement("canvas");
    const parts: Blob[] = [];
    let recorder: MediaRecorder | undefined;
    let track: CanvasCaptureMediaStreamTrack | undefined;
    const started = Date.now();
    let bytes = 0;
    while (!stopped && Date.now() - started < RECORD_SECONDS * 1000 && bytes < RECORD_MAX_BYTES) {
      const at = Date.now();
      const jpeg = await dev.frame().catch(() => undefined);
      const bitmap = jpeg && (await createImageBitmap(new Blob([jpeg as BlobPart], { type: "image/jpeg" })).catch(() => undefined));
      if (bitmap) {
        if (!recorder) {
          // The video's size is the first picture's, even for the encoder.
          canvas.width = Math.max(2, bitmap.width & ~1);
          canvas.height = Math.max(2, bitmap.height & ~1);
          const stream = canvas.captureStream(0);
          track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
          recorder = new MediaRecorder(stream, { mimeType: VIDEO_TYPE, videoBitsPerSecond: RECORD_BITS });
          recorder.ondataavailable = (e) => {
            if (!e.data.size) return;
            parts.push(e.data);
            bytes += e.data.size;
          };
          recorder.start(1000);
        }
        // A window resized meanwhile keeps its shape, centred, rather than being stretched to the first size.
        const g = canvas.getContext("2d");
        const fit = Math.min(canvas.width / bitmap.width, canvas.height / bitmap.height);
        const w = bitmap.width * fit;
        const h = bitmap.height * fit;
        if (g) {
          if (w < canvas.width || h < canvas.height) g.clearRect(0, 0, canvas.width, canvas.height);
          g.drawImage(bitmap, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
        }
        bitmap.close();
        track?.requestFrame();
      }
      onSeconds(Math.floor((Date.now() - started) / 1000));
      await new Promise((next) => setTimeout(next, Math.max(0, FRAME_MS - (Date.now() - at))));
    }
    if (!recorder) return undefined;
    const ended = new Promise((end) => (recorder.onstop = end));
    recorder.stop();
    await ended;
    return new Blob(parts, { type: "video/mp4" });
  })().catch(() => undefined);
  return { stop: () => void (stopped = true), done };
}

const canRecord = () => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(VIDEO_TYPE) && !!window.landrop?.dev?.frame;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Developer mode's state from the host app, kept up to date; undefined outside the laptop's own window. */
export function useDevMode(): DevState | undefined {
  const [state, setState] = useState<DevState>();
  useEffect(() => {
    const dev = window.landrop?.dev;
    if (!dev) return;
    void dev
      .get()
      .then((now) => now && setState(now))
      .catch(() => {});
    return dev.onState(setState);
  }, []);
  return state;
}

// ---------- Pictures and recordings ----------

/**
 * Screenshots and recordings as URLs to show, kept while the app is open. A name with a "/" is a path in the repo
 * (another device's, or this computer's once sent), fetched through the host app; anything else is on this computer.
 * Four at a time, so a long list doesn't send dozens of requests at once.
 */
const media = new Map<string, Promise<string | undefined>>();
let fetching = 0;
const waitingToFetch: (() => void)[] = [];

function mediaUrl(name: string): Promise<string | undefined> {
  const known = media.get(name);
  if (known) return known;
  const dev = window.landrop?.dev;
  const load = async () => {
    if (!dev) return undefined;
    if (name.endsWith(".jpg") && !name.includes("/")) return dev.shot(name);
    const bytes = name.includes("/") ? await dev.remote?.(name) : await dev.video(name);
    return bytes ? URL.createObjectURL(new Blob([bytes as BlobPart], { type: name.endsWith(".mp4") ? "video/mp4" : "image/jpeg" })) : undefined;
  };
  const queued = (async () => {
    if (fetching >= 4) await new Promise<void>((go) => waitingToFetch.push(go));
    fetching++;
    try {
      return await load();
    } catch {
      return undefined;
    } finally {
      fetching--;
      waitingToFetch.shift()?.();
    }
  })();
  media.set(name, queued);
  // Not kept when it failed, so it's tried again next time it's shown.
  void queued.then((url) => url || media.delete(name));
  return queued;
}

/** A picture or recording already in hand, such as one just taken. */
const knownMedia = (name: string, url: string) => void media.set(name, Promise.resolve(url));

function useMedia(name: string | undefined) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!name) return;
    let live = true;
    void mediaUrl(name).then((u) => live && setUrl(u));
    return () => {
      live = false;
      setUrl(undefined);
    };
  }, [name]);
  return url;
}

// ---------- Where an issue stands, and the filters ----------

type Status = "All" | "Open" | "Fixed" | "Partly" | "Closed";
const STATUSES: { key: Status; none: string }[] = [
  { key: "All", none: "No issues" },
  { key: "Open", none: "No open issues" },
  { key: "Fixed", none: "No fixed issues" },
  { key: "Partly", none: "No partly fixed issues" },
  { key: "Closed", none: "No closed issues" },
];
/** Unmarked, or marked something this version doesn't know, is open. */
const statusOf = (issue: DevIssue): Status => (issue.status === "fixed" ? "Fixed" : issue.status === "partly" ? "Partly" : issue.status === "closed" ? "Closed" : "Open");

type When = "Any" | "Today" | "Week" | "Older";
const WHENS: { key: When; chip: string; none: string }[] = [
  { key: "Any", chip: "Any time", none: "" },
  { key: "Today", chip: "Today", none: " today" },
  { key: "Week", chip: "Last 7 days", none: " in the last 7 days" },
  { key: "Older", chip: "Older", none: " older than a week" },
];
const DAY = 86_400_000;
const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);
/** By calendar day here: the last 7 days are today and the six before it. A clock ahead of this one's counts as today. */
function inWhen(when: When, at: number, today: number) {
  const day = startOfDay(at);
  if (when === "Today") return day >= today;
  if (when === "Week") return day > today - 7 * DAY;
  if (when === "Older") return day <= today - 7 * DAY;
  return true;
}

const THIS_COMPUTER = "This computer";
/** Which kind of device wrote it: the developer's way to look at the phones, the Macs or the Windows PCs. */
type From = "All" | "Android" | "Mac" | "Windows";
const FROMS: From[] = ["All", "Android", "Mac", "Windows"];
/** A laptop's model reads "Mac …" or "Windows PC"; a phone's is its maker and model. */
const platformOf = (issue: DevIssue, own: boolean): From => {
  const device = own ? (navigator.userAgent.includes("Mac") ? "Mac" : "Windows") : (issue.device ?? "");
  return device.startsWith("Mac") ? "Mac" : device.startsWith("Windows") ? "Windows" : "Android";
};
/** Which device wrote it: this computer, or the LANDrop name the other device sent, else its model. */
const deviceOf = (issue: DevIssue, own: boolean) => (own ? THIS_COMPUTER : (issue.name ?? issue.device ?? "Another device"));

/** The filters' last picks, kept while the app is open, as the Android app keeps them. */
let keptStatus: Status = "Open";
let keptWhen: When = "Any";
let keptFrom: From = "All";
let keptQuery = "";
/** The website's list from the last time it was read, so the list opens with it at once. */
let keptShared: DevIssue[] = [];

/** "Fixed · next release", "Fixed · v0.2.19", "Partly fixed", "Closed"; undefined when it isn't marked. */
function fixLabel(issue: DevIssue) {
  if (issue.status === "fixed") {
    const release = (issue.fixedIn ?? "").replace("(not out yet)", "").trim();
    return release ? `Fixed · ${release}` : "Fixed";
  }
  if (issue.status === "partly") return "Partly fixed";
  if (issue.status === "closed") return "Closed";
  return undefined;
}

/** Issues by day, newest first, each day labelled Today, Yesterday, "14 Dec" or "14 Dec 2025". */
function byDay(issues: DevIssue[], today: number) {
  const days: { key: number; label: string; issues: DevIssue[] }[] = [];
  for (const issue of [...issues].sort((a, b) => b.at - a.at)) {
    const key = startOfDay(issue.at);
    let day = days.at(-1);
    if (day?.key !== key) {
      const d = new Date(key);
      const label =
        key >= today
          ? "Today"
          : key === startOfDay(today - DAY / 2)
            ? "Yesterday"
            : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === new Date(today).getFullYear() ? {} : { year: "numeric" }) });
      day = { key, label, issues: [] };
      days.push(day);
    }
    day.issues.push(issue);
  }
  return days;
}

const timeOf = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const dayAndTime = (at: number) => `${new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${timeOf(at)}`;

// ---------- The floating button ----------

/**
 * Developer mode's floating button in the laptop's window, as on the Android app: it can be dragged anywhere and rests
 * against the nearer side. A click takes a picture of the window and opens a new issue with it; the issues from every
 * device are a step back from there. While Developer mode is on, the window's own errors are written down too.
 */
export function DevBubble() {
  const state = useDevMode();
  const on = !!state?.on;
  const [taking, setTaking] = useState(false);
  const [open, setOpen] = useState(false);
  const [screen, setScreen] = useState<DevShot>();
  const [recording, setRecording] = useState<{ stop: () => void; seconds: number }>();
  const [toast, setToast] = useState<ToastNotice>();

  useEffect(() => {
    const dev = window.landrop?.dev;
    if (!on || !dev) return;
    const report = (message: string, stack?: string) => {
      // The browser's own harmless notice, not a fault in LANDrop.
      if (/ResizeObserver loop/.test(message)) return;
      void dev.error({ message, stack }).catch(() => {});
    };
    const onError = (e: ErrorEvent) => report(e.message || "Window error", e.error instanceof Error ? e.error.stack : `${e.filename}:${e.lineno}:${e.colno}`);
    const onRejection = (e: PromiseRejectionEvent) => report(e.reason instanceof Error ? e.reason.message : String(e.reason), e.reason instanceof Error ? e.reason.stack : undefined);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [on]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), toastMs(toast.text));
    return () => clearTimeout(timer);
  }, [toast]);

  if (!state?.on) return null;
  const dev = window.landrop?.dev;
  const waiting = state.issues.filter((i) => !i.uploaded).length;

  const capture = async () => {
    // Two frames without the button, then the window's picture.
    setTaking(true);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const taken = await dev?.capture().catch(() => undefined);
    if (taken) knownMedia(taken.name, taken.url);
    setTaking(false);
    setScreen(taken);
    setOpen(true);
  };
  /** Records the window with the issues out of the way; the recording's name once it's kept. */
  const record = (): Promise<string | undefined> => {
    if (!dev) return Promise.resolve(undefined);
    const recorder = recordWindow(dev, (seconds) => setRecording((now) => now && { ...now, seconds }));
    setRecording({ stop: recorder.stop, seconds: 0 });
    return recorder.done.then(async (blob) => {
      const name = blob && (await dev.keepVideo(new Uint8Array(await blob.arrayBuffer())).catch(() => undefined));
      setRecording(undefined);
      if (blob && name) {
        knownMedia(name, URL.createObjectURL(blob));
        return name;
      }
      setToast({ text: blob ? "The recording was too big to send. Try a shorter one." : "Couldn't record the window.", n: Date.now() });
      return undefined;
    });
  };

  return (
    <>
      {recording && (
        <button
          onClick={recording.stop}
          aria-label="Stop recording"
          className="fixed right-3 top-[38%] z-[100] flex h-12 items-center gap-2 rounded-full bg-foreground px-4 text-panel transition-transform active:scale-95"
        >
          <span className="size-2.5 animate-pulse rounded-full bg-danger" />
          <span className="text-[14px] font-semibold tabular-nums">Stop · {clock(recording.seconds)}</span>
        </button>
      )}
      {!taking && !open && !recording && <Bubble waiting={waiting} onOpen={() => void capture()} />}
      {open && (
        <IssuesPanel
          state={state}
          screen={screen}
          recording={!!recording}
          record={record}
          onClose={() => {
            setScreen(undefined);
            setOpen(false);
          }}
        />
      )}
      <Toast notice={toast} onGone={() => setToast(undefined)} />
    </>
  );
}

const BUBBLE = 52;
const EDGE = 12;
const SPOT_KEY = "landrop.devBubble";

/** Where the button rests: which side, and how far down. */
function readSpot(): { right: boolean; y: number } {
  try {
    const kept = JSON.parse(localStorage.getItem(SPOT_KEY) ?? "null") as { right?: unknown; y?: unknown } | null;
    if (kept && typeof kept.right === "boolean" && typeof kept.y === "number") return { right: kept.right, y: kept.y };
  } catch {
    // No storage, or something odd in it: the button starts on the right.
  }
  return { right: true, y: 160 };
}

/** The button itself, with how many issues wait to send. Dragged, it follows; let go, it slides to the nearer side. */
function Bubble({ waiting, onOpen }: { waiting: number; onOpen: () => void }) {
  const [spot, setSpot] = useState(readSpot);
  const [drag, setDrag] = useState<{ x: number; y: number }>();
  const [, setSize] = useState(0);
  const start = useRef<{ px: number; py: number; x: number; y: number; moved: boolean }>(undefined);
  const dragged = useRef(false);
  useEffect(() => {
    const resized = () => setSize(window.innerWidth * 10_000 + window.innerHeight);
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, []);
  const w = window.innerWidth;
  const h = window.innerHeight;
  const clamp = (n: number, max: number) => Math.min(Math.max(n, 0), Math.max(0, max));
  const rest = { x: spot.right ? w - BUBBLE - EDGE : EDGE, y: clamp(spot.y, h - BUBBLE - EDGE) };
  const at = drag ?? rest;

  return (
    <button
      aria-label={waiting ? `Write an issue (${waiting} waiting to send)` : "Write an issue"}
      title="Developer mode: write an issue. Drag to move."
      style={{ left: at.x, top: at.y }}
      className={`fixed z-[100] flex size-[52px] touch-none items-center justify-center rounded-full bg-danger text-panel ${drag ? "cursor-grabbing" : "transition-[left,top] duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)]"}`}
      onPointerDown={(e) => {
        dragged.current = false;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { px: e.clientX, py: e.clientY, ...rest, moved: false };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) return;
        const dx = e.clientX - s.px;
        const dy = e.clientY - s.py;
        if (!s.moved && Math.hypot(dx, dy) < 5) return;
        s.moved = true;
        setDrag({ x: clamp(s.x + dx, w - BUBBLE), y: clamp(s.y + dy, h - BUBBLE) });
      }}
      onPointerUp={() => {
        const moved = start.current?.moved;
        start.current = undefined;
        if (!moved || !drag) return;
        dragged.current = true;
        const next = { right: drag.x + BUBBLE / 2 > w / 2, y: drag.y };
        setDrag(undefined);
        setSpot(next);
        try {
          localStorage.setItem(SPOT_KEY, JSON.stringify(next));
        } catch {
          // Not kept: it starts on the right next time.
        }
      }}
      onPointerCancel={() => {
        start.current = undefined;
        setDrag(undefined);
      }}
      onClick={() => {
        // The click that ends a drag doesn't open it.
        if (dragged.current) dragged.current = false;
        else onOpen();
      }}
    >
      <NewChatIcon size={24} />
      {waiting > 0 && (
        <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-foreground px-1 text-[11px] font-bold tabular-nums text-panel">
          {waiting}
        </span>
      )}
    </button>
  );
}

// ---------- The screens ----------

/** One full-window screen over the app, like the Android app's: a back button, a title, and what's on it. */
function Screen({
  title,
  subtitle,
  onBack,
  action,
  footer,
  hidden = false,
  children,
}: {
  title: string;
  subtitle?: string;
  onBack: () => void;
  action?: ReactNode;
  footer?: ReactNode;
  hidden?: boolean;
  children: ReactNode;
}) {
  useEscape(() => !hidden && onBack());
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} className={`fixed inset-0 z-[65] flex flex-col bg-panel text-foreground ${hidden ? "hidden" : ""}`}>
      <div className="flex h-16 shrink-0 items-center gap-1 px-2">
        <button onClick={onBack} aria-label="Back" title="Back" className="flex size-11 items-center justify-center rounded-full hover:bg-hover">
          <BackIcon size={24} />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[22px] font-bold leading-7">{title}</h2>
          {subtitle && <p className="truncate text-[13px] text-muted">{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-[env(keyboard-inset-height,0px)]">
        <div className="mx-auto w-full max-w-2xl">{children}</div>
      </div>
      {footer && <div className="mx-auto flex w-full max-w-2xl shrink-0 flex-col gap-2 p-4">{footer}</div>}
    </div>,
    document.body,
  );
}

/** Every issue on the website, from every device, with this computer's own not yet sent among them; click one to read it. */
function IssuesPanel({
  state,
  screen,
  recording,
  record,
  onClose,
}: {
  state: DevState;
  screen?: DevShot;
  recording: boolean;
  record: () => Promise<string | undefined>;
  onClose: () => void;
}) {
  const dev = window.landrop?.dev;
  const mine = state.issues;
  const [shared, setShared] = useState(keptShared);
  // A new issue opens straight away when there's a fresh picture of the window to go with it.
  const [editing, setEditing] = useState<DevIssue | "new" | undefined>(screen ? "new" : undefined);
  const [fresh, setFresh] = useState(screen?.name);
  const [reading, setReading] = useState<string>();
  /** While the issues are being read again: the Refresh button turns. */
  const [refreshing, setRefreshing] = useState(false);

  const refresh = () => {
    const read = dev?.shared?.();
    if (!read) return;
    setRefreshing(true);
    // At least a turn, so a quick answer still shows it happened.
    const turn = new Promise((done) => setTimeout(done, 600));
    void read
      .then((list) => {
        if (!list) return;
        keptShared = list;
        setShared(list);
        // This computer's copies of issues the repo now has go: the repo's copy carries the status added there.
        for (const issue of mine) if (issue.uploaded && list.some((s) => s.id === issue.id)) void dev?.remove(issue.id).catch(() => {});
      })
      .catch(() => {})
      .finally(() => void turn.then(() => setRefreshing(false)));
  };
  useEffect(refresh, [dev]);

  // This computer's copy wins: it has the newest words while they send, and only it can be changed.
  const issues = [...mine, ...shared.filter((s) => !mine.some((m) => m.id === s.id))].sort((a, b) => b.at - a.at);
  const own = (issue: DevIssue) => mine.some((m) => m.id === issue.id);

  if (editing) {
    return (
      <IssueEditor
        issue={editing === "new" ? undefined : editing}
        firstShot={editing === "new" ? fresh : undefined}
        hidden={recording}
        record={record}
        onDone={() => {
          setFresh(undefined);
          setEditing(undefined);
        }}
      />
    );
  }
  const open = issues.find((i) => i.id === reading);
  if (open) {
    return <IssueDetail issue={open} own={own(open)} uploading={state.uploading === open.id} onEdit={() => setEditing(open)} onBack={() => setReading(undefined)} />;
  }
  return (
    <IssuesList
      issues={issues}
      own={own}
      uploading={state.uploading}
      problem={state.problem}
      canClear={mine.some((i) => i.uploaded)}
      refreshing={refreshing}
      onRefresh={() => {
        refresh();
        void dev?.retry().catch(() => {});
      }}
      onOpen={setReading}
      onNew={() => setEditing("new")}
      onClear={() => {
        for (const issue of mine.filter((i) => i.uploaded)) void dev?.remove(issue.id).catch(() => {});
      }}
      onClose={() => {
        // A picture of the window that went into no issue is thrown away.
        if (fresh) void dev?.discard([fresh]).catch(() => {});
        onClose();
      }}
    />
  );
}

function IssuesList({
  issues,
  own,
  uploading,
  problem,
  canClear,
  refreshing,
  onRefresh,
  onOpen,
  onNew,
  onClear,
  onClose,
}: {
  issues: DevIssue[];
  own: (issue: DevIssue) => boolean;
  uploading?: string;
  problem?: string;
  canClear: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onOpen: (id: string) => void;
  onNew: () => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const [status, setStatus] = useState(keptStatus);
  const [when, setWhen] = useState(keptWhen);
  const [from, setFrom] = useState(keptFrom);
  const [query, setQuery] = useState(keptQuery);
  const [filtering, setFiltering] = useState(false);
  // Each issue's words in lower case, made once per list rather than on every key.
  const texts = useMemo(() => new Map(issues.map((i) => [i, [i.title, ...i.points, i.fixNote ?? ""].join("\n").toLowerCase()])), [issues]);
  // Every word typed must be in the title, the points or the fix note, in any order.
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const today = startOfDay(Date.now());
  const inView = issues.filter(
    (i) => inWhen(when, i.at, today) && (from === "All" || platformOf(i, own(i)) === from) && words.every((w) => texts.get(i)!.includes(w)),
  );
  const count = (s: Status) => (s === "All" ? inView.length : inView.filter((i) => statusOf(i) === s).length);
  const days = byDay(
    inView.filter((i) => status === "All" || statusOf(i) === status),
    today,
  );
  const pick = (next: { status?: Status; when?: When; from?: From }) => {
    if (next.status) setStatus((keptStatus = next.status));
    if (next.when) setWhen((keptWhen = next.when));
    if (next.from) setFrom((keptFrom = next.from));
  };
  const search = (text: string) => setQuery((keptQuery = text));
  // How many the list shows now, filters and all.
  const shown = days.reduce((sum, day) => sum + day.issues.length, 0);
  // Something other than the usual open issues is showing.
  const filtered = status !== "Open" || when !== "Any" || from !== "All";

  return (
    <Screen
      title="Issues"
      subtitle={`${shown === 1 ? "1 issue" : `${shown.toLocaleString()} issues`} from every device using this repo`}
      onBack={onClose}
      action={
        <>
          <div className="relative">
            <button
              onClick={() => setFiltering((on) => !on)}
              aria-label="Filters"
              aria-expanded={filtering}
              title="Filters"
              className={`relative flex size-11 items-center justify-center rounded-full hover:bg-hover ${filtering ? "bg-hover" : ""}`}
            >
              <Setting4 size={22} color="currentColor" variant="Linear" aria-hidden />
              {filtered && <span className="absolute right-2.5 top-2.5 size-2 rounded-full bg-accent" />}
            </button>
            {filtering && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setFiltering(false)} aria-hidden />
                <div className="absolute right-0 top-12 z-20 w-[min(22rem,calc(100vw-2rem))] rounded-2xl bg-bar p-4">
                  <FilterGroup title="Status">
                    {STATUSES.map((s) => (
                      <Chip key={s.key} label={s.key} count={count(s.key)} on={status === s.key} onClick={() => pick({ status: s.key })} />
                    ))}
                  </FilterGroup>
                  <FilterGroup title="Time">
                    {WHENS.map((w) => (
                      <Chip key={w.key} label={w.chip} on={when === w.key} onClick={() => pick({ when: w.key })} />
                    ))}
                  </FilterGroup>
                  <FilterGroup title="Device">
                    {FROMS.map((f) => (
                      <Chip key={f} label={f} on={from === f} onClick={() => pick({ from: f })} />
                    ))}
                  </FilterGroup>
                </div>
              </>
            )}
          </div>
          <button
            onClick={onRefresh}
            disabled={refreshing}
            aria-label={refreshing ? "Refreshing" : "Refresh"}
            title="Refresh"
            className={`flex size-11 items-center justify-center rounded-full hover:bg-hover ${refreshing ? "text-accent" : ""}`}
          >
            <span className={`flex ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}>
              <RestartIcon size={22} />
            </span>
          </button>
        </>
      }
      footer={
        <>
          <button onClick={onNew} className={`${FILLED_BUTTON} h-12 w-full text-[15px]`}>
            New issue
          </button>
          {/* Off this computer only: the repo keeps them, and they still show here from there. */}
          {canClear && (
            <button onClick={onClear} className={`${TEXT_BUTTON} h-12 w-full bg-field text-[15px]`}>
              Clear from this computer
            </button>
          )}
        </>
      }
    >
      {/* Stays at the top while the list scrolls under it. */}
      {issues.length > 0 && (
        <div className="sticky top-0 z-[1] bg-panel px-4 pb-1 pt-1">
          <label className="flex h-10 items-center gap-2.5 rounded-xl bg-field px-3 text-muted transition-colors focus-within:bg-hover">
            <SearchIcon size={18} />
            <input
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="Search issues"
              aria-label="Search issues"
              className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted select-text [-webkit-user-select:text]"
            />
            {query && (
              <button
                onClick={() => search("")}
                aria-label="Clear search"
                title="Clear"
                className="flex size-6 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-panel hover:text-foreground"
              >
                <CloseIcon size={14} />
              </button>
            )}
          </label>
        </div>
      )}
      {problem && (
        <div className="mx-4 my-1 flex items-center gap-2 rounded-2xl bg-bar py-1 pl-3.5 pr-1">
          <span className="shrink-0 text-danger">
            <AlertIcon size={18} />
          </span>
          <p className="min-w-0 flex-1 py-2 text-[13px] leading-[18px]">{problem}</p>
          <button onClick={onRefresh} className={TEXT_BUTTON}>
            Try again
          </button>
        </div>
      )}
      {issues.length === 0 ? (
        <div className="flex flex-col items-center px-8 py-16 text-center">
          <span className="text-muted">
            <NewChatIcon size={40} />
          </span>
          <p className="mt-3 text-[17px] font-semibold">No issues yet</p>
          <p className="mt-1.5 text-[14px] leading-5 text-muted">Write down what went wrong, point by point, with screenshots. Each one keeps the app&apos;s log from when it was written.</p>
        </div>
      ) : (
        <>
          {days.length === 0 ? (
            <div className="flex flex-col items-center px-8 py-16 text-center">
              <p className="text-[17px] font-semibold">
                {words.length > 0 ? (
                  `No issues match “${query.trim()}”${status !== "All" || when !== "Any" || from !== "All" ? " with these filters" : ""}`
                ) : (
                  <>
                    {STATUSES.find((s) => s.key === status)!.none}
                    {WHENS.find((w) => w.key === when)!.none}
                    {from !== "All" ? ` from ${from === "Android" ? "phones" : `${from}s`}` : ""}
                  </>
                )}
              </p>
              {words.length > 0 ? (
                <button onClick={() => search("")} className={`${TEXT_BUTTON} mt-1`}>
                  Clear search
                </button>
              ) : (status !== "All" || when !== "Any" || from !== "All") && (
                <button onClick={() => pick({ status: "All", when: "Any", from: "All" })} className={`${TEXT_BUTTON} mt-1`}>
                  Show all
                </button>
              )}
            </div>
          ) : (
            <div className="px-4 pb-4">
              {days.map((day) => (
                <section key={day.key}>
                  <h3 className="px-1.5 pb-2 pt-[18px] text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{day.label}</h3>
                  {day.issues.map((issue) => (
                    <IssueCard key={issue.id} issue={issue} own={own(issue)} uploading={uploading === issue.id} onOpen={() => onOpen(issue.id)} />
                  ))}
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </Screen>
  );
}

/** One group of filters in the filter panel: its name, then its choices, wrapping. */
function FilterGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="pb-3 last:pb-0">
      <h3 className="pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{title}</h3>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** A filter, with how many it holds when that helps, the count a little bolder than the name. */
function Chip({ label, count, on, onClick }: { label: string; count?: number; on: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl px-3 text-[13px] font-medium transition-colors ${on ? "bg-foreground text-panel" : "bg-field text-muted hover:bg-hover"}`}
    >
      {label}
      {count !== undefined && <span className="font-semibold tabular-nums">{count.toLocaleString()}</span>}
    </button>
  );
}

/**
 * Where an issue stands, in one pill: sending or waiting to send while it's only on this computer, then open, fixed
 * (the accent), partly fixed (amber) or closed. Each ink is 4.5:1 or more on its tint in both themes.
 */
function StatusPill({ issue, uploading }: { issue: DevIssue; uploading: boolean }) {
  const [label, look] = uploading
    ? ["Sending…", "bg-field text-muted"]
    : !issue.uploaded
      ? ["Waiting to send", "bg-field text-muted"]
      : {
          Fixed: ["Fixed", "bg-chip-on text-chip-on-ink"],
          Partly: ["Partly fixed", "bg-banner text-banner-ink"],
          Closed: ["Closed", "bg-field text-muted"],
          Open: ["Open", "bg-field text-foreground"],
          All: ["Open", "bg-field text-foreground"],
        }[statusOf(issue)];
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-medium ${look}`}>{label}</span>;
}

/** One issue in the list: its title, one pill for where it stands, then who and when, the fix, two points and the pictures. */
function IssueCard({ issue, own, uploading, onOpen }: { issue: DevIssue; own: boolean; uploading: boolean; onOpen: () => void }) {
  const fix = fixLabel(issue);
  const note = issue.fixNote?.trim();
  return (
    <button onClick={onOpen} className="mb-2.5 flex w-full flex-col rounded-[22px] bg-bar p-4 text-left transition-colors hover:bg-hover">
      <span className="flex w-full items-start gap-2.5">
        <span className="line-clamp-2 min-w-0 flex-1 text-[16px] font-semibold leading-[21px]">{issue.title}</span>
        <StatusPill issue={issue} uploading={uploading} />
      </span>
      <span className="mt-1 truncate text-[12.5px] text-muted">
        {deviceOf(issue, own)} · {timeOf(issue.at)}
      </span>
      {fix && (note || fix.includes(" · ")) && <span className="mt-2 w-full truncate text-[13px] leading-[18px] text-muted">{[fix, note].filter(Boolean).join(" — ")}</span>}
      {issue.points.length > 0 && (
        <span className="mt-2 block w-full">
          {issue.points.slice(0, 2).map((p, i) => (
            <Bullet key={i} text={p} oneLine />
          ))}
          {issue.points.length > 2 && <span className="block pl-[17px] pt-0.5 text-[12.5px] text-muted">+{(issue.points.length - 2).toLocaleString()} more</span>}
        </span>
      )}
      {(issue.shots.length > 0 || issue.video) && (
        <span className="mt-2.5 flex gap-1.5">
          {issue.shots.slice(0, 4).map((name) => (
            <Thumb key={name} name={name} className="size-14" />
          ))}
          {issue.shots.length > 4 && <span className="flex size-14 items-center justify-center rounded-xl bg-field text-[13px] font-semibold text-muted">+{(issue.shots.length - 4).toLocaleString()}</span>}
          {issue.video && (
            <span className="flex size-14 items-center justify-center rounded-xl bg-field text-muted">
              <VideoIcon size={22} />
            </span>
          )}
        </span>
      )}
    </button>
  );
}

function Bullet({ text, oneLine = false }: { text: string; oneLine?: boolean }) {
  return (
    <span className="flex w-full py-0.5">
      <span className="mr-2.5 ml-0.5 mt-2 size-[5px] shrink-0 rounded-full bg-chip-on-ink" />
      <span className={`min-w-0 text-[14px] leading-5 text-foreground/85 ${oneLine ? "truncate" : "whitespace-pre-wrap break-words"}`}>{text}</span>
    </span>
  );
}

/** A screenshot, cropped to fill its tile; or whole, at its own shape. */
function Thumb({ name, className, whole = false }: { name: string; className: string; whole?: boolean }) {
  const url = useMedia(name);
  return (
    <span className={`block shrink-0 overflow-hidden rounded-xl bg-field ${whole && url ? "" : className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a data or blob URL from the host app */}
      {url && <img src={url} alt="" className={whole ? "block w-full" : "size-full object-cover"} />}
    </span>
  );
}

/** One issue to read: who wrote it, its points, its screenshots large and its recording. A screenshot opens full size. */
function IssueDetail({ issue, own, uploading, onEdit, onBack }: { issue: DevIssue; own: boolean; uploading: boolean; onEdit: () => void; onBack: () => void }) {
  const [viewing, setViewing] = useState<string>();
  const video = useMedia(issue.video);
  const fix = fixLabel(issue);
  const note = issue.fixNote?.trim();
  return (
    <Screen
      title="Issue"
      onBack={onBack}
      hidden={!!viewing}
      action={
        own && (
          <button onClick={onEdit} className={TEXT_BUTTON}>
            Edit
          </button>
        )
      }
    >
      <div className="px-5 pb-8">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-[13px] text-muted">
            {deviceOf(issue, own)} · {dayAndTime(issue.at)}
          </p>
          <StatusPill issue={issue} uploading={uploading} />
        </div>
        <h3 className="mt-2.5 break-words text-[22px] font-bold leading-7">{issue.title}</h3>
        {/* The fix: which release (the pill already says how it stands), then the developer's note on what was done. */}
        {fix?.includes(" · ") && <p className="mt-2 text-[13px] font-medium text-muted">{fix}</p>}
        {fix && note && <p className="mt-1 whitespace-pre-wrap text-[13.5px] leading-[19px] text-muted">{note}</p>}
        <div className="mt-3.5">
          {issue.points.map((p, i) => (
            <Bullet key={i} text={p} />
          ))}
        </div>
        {issue.shots.length > 0 && (
          <>
            <Label>Screenshots</Label>
            <div className="grid grid-cols-2 gap-2.5">
              {issue.shots.map((name, i) => (
                <button key={name} onClick={() => setViewing(name)} aria-label={`Screenshot ${i + 1}, full size`} className="self-start">
                  <Thumb name={name} className="aspect-[4/3] w-full" whole />
                </button>
              ))}
            </div>
          </>
        )}
        {issue.video && (
          <>
            <Label>Screen recording</Label>
            {video ? (
              <video src={video} controls aria-label="Screen recording" className="max-h-[60vh] w-full rounded-2xl bg-field" />
            ) : (
              <p className="flex h-24 items-center justify-center rounded-2xl bg-bar text-[14px] text-muted">Opening the recording…</p>
            )}
          </>
        )}
        {issue.folder && (
          <a href={REPO_TREE + issue.folder} target="_blank" rel="noreferrer" className={`${TEXT_BUTTON} -ml-4 mt-4 inline-block`}>
            Open in GitHub
          </a>
        )}
      </div>
      {viewing && <ShotViewer name={viewing} onClose={() => setViewing(undefined)} />}
    </Screen>
  );
}

const Label = ({ children }: { children: ReactNode }) => <p className="pb-2.5 pt-5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{children}</p>;

/** A screenshot at full size over everything; a click or Escape closes it. */
function ShotViewer({ name, onClose }: { name: string; onClose: () => void }) {
  const small = useMedia(name);
  // Where lists get a small one (a browser guest's page), the full-size one is read for here; the small one shows meanwhile.
  const [full, setFull] = useState<string>();
  useEffect(() => {
    const read = window.landrop?.dev?.fullShot;
    if (!read) return;
    let live = true;
    void read(name).then((u) => live && setFull(u), () => {});
    return () => {
      live = false;
      setFull(undefined);
    };
  }, [name]);
  const url = full ?? small;
  useEscape(onClose);
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Screenshot" onClick={onClose} className="fixed inset-0 z-[66] flex items-center justify-center bg-black p-6">
      {/* eslint-disable-next-line @next/next/no-img-element -- a data or blob URL from the host app */}
      {url && <img src={url} alt="Screenshot" className="max-h-full max-w-full object-contain" />}
      <button onClick={onClose} aria-label="Close" className="absolute right-3 top-3 flex size-11 items-center justify-center rounded-full text-white hover:bg-white/15">
        <CloseIcon size={24} />
      </button>
    </div>,
    document.body,
  );
}

/** Writing an issue, or changing one: a title, what happened point by point, screenshots and a recording. Save sends it. */
function IssueEditor({
  issue,
  firstShot,
  hidden,
  record,
  onDone,
}: {
  issue?: DevIssue;
  firstShot?: string;
  hidden: boolean;
  record: () => Promise<string | undefined>;
  onDone: () => void;
}) {
  const dev = window.landrop?.dev;
  const [title, setTitle] = useState(issue?.title ?? "");
  const [points, setPoints] = useState(issue?.points.length ? issue.points.map((p) => BULLET + p).join("\n") : BULLET);
  const [shots, setShots] = useState<string[]>(issue ? issue.shots : firstShot ? [firstShot] : []);
  const [video, setVideo] = useState(issue?.video);
  const [problem, setProblem] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<string>();
  /** Pictures and recordings added while this was open: dropped again if it's cancelled. */
  const added = useRef<string[]>(firstShot ? [firstShot] : []);
  const picker = useRef<HTMLInputElement>(null);
  const described = useRef<HTMLTextAreaElement>(null);
  // As on the phone, the keyboard covers Save and Cancel rather than pushing them up (Chrome on Android; elsewhere the
  // page still shrinks). The scroll area keeps clear of it with env(keyboard-inset-height).
  useEffect(() => {
    const keyboard = (navigator as Navigator & { virtualKeyboard?: { overlaysContent: boolean } }).virtualKeyboard;
    if (!keyboard) return;
    const was = keyboard.overlaysContent;
    keyboard.overlaysContent = true;
    return () => void (keyboard.overlaysContent = was);
  }, []);

  const attach = async (files: File[]) => {
    if (!dev || !files.length) return;
    setAdding(true);
    let room = MAX_SHOTS - shots.length;
    for (const file of files) {
      if (room <= 0) break;
      const kept = await dev.attach(new Uint8Array(await file.arrayBuffer())).catch(() => undefined);
      if (!kept) continue;
      room--;
      knownMedia(kept.name, kept.url);
      added.current.push(kept.name);
      setShots((list) => [...list, kept.name].slice(0, MAX_SHOTS));
    }
    setAdding(false);
  };
  const recordAgain = async () => {
    const name = await record();
    if (!name) return;
    added.current.push(name);
    setVideo(name);
  };
  const save = async () => {
    const kept = points
      .split("\n")
      .map((line) => line.replace(/^•\s?/, "").trim())
      .filter(Boolean);
    const said = await dev?.save({ id: issue?.id, title, points: kept, shots, video }).catch(() => "Couldn't save it. Try again.");
    if (said) return setProblem(said);
    // Anything added and then taken out again goes.
    const unused = added.current.filter((n) => !shots.includes(n) && n !== video);
    if (unused.length) void dev?.discard(unused).catch(() => {});
    onDone();
  };
  const cancel = () => {
    void dev?.discard(added.current).catch(() => {});
    onDone();
  };
  const remove = () => {
    if (!issue) return;
    void dev?.remove(issue.id).catch(() => {});
    onDone();
  };
  /** Enter starts the next point with its bullet. */
  const nextPoint = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const el = e.currentTarget;
    const at = el.selectionStart;
    const next = points.slice(0, at) + "\n" + BULLET + points.slice(el.selectionEnd);
    setPoints(next);
    requestAnimationFrame(() => described.current?.setSelectionRange(at + 1 + BULLET.length, at + 1 + BULLET.length));
  };

  return (
    <Screen
      title={issue ? "Edit issue" : "New issue"}
      onBack={cancel}
      hidden={hidden || !!viewing}
      footer={
        <>
          {problem && <p className="pb-1 text-[13px] text-danger">{problem}</p>}
          <button onClick={() => void save()} disabled={!title.trim() || adding} className={`${FILLED_BUTTON} h-12 w-full text-[15px]`}>
            Save
          </button>
          <button onClick={cancel} className={`${TEXT_BUTTON} h-12 w-full bg-field text-[15px]`}>
            Cancel
          </button>
          {issue && (
            <button onClick={remove} className={`${TEXT_BUTTON} w-full !text-danger`}>
              Delete from this computer
            </button>
          )}
        </>
      }
    >
      <div
        className="px-4 pb-6"
        onPaste={(e) => {
          // A copied picture can be pasted in, as on the Android app.
          const pictures = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
          if (!pictures.length) return;
          e.preventDefault();
          void attach(pictures);
        }}
      >
        <Group>What went wrong</Group>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          autoFocus
          aria-label="Title"
          placeholder="A short title"
          className="h-12 w-full rounded-2xl bg-field px-4 text-[16px] outline-none transition-colors placeholder:text-muted focus:bg-hover"
        />
        <Group>What happened, point by point</Group>
        <div className="relative">
          {points === BULLET && <span className="pointer-events-none absolute left-4 top-3.5 text-[15px] leading-[22px] text-muted">{BULLET}e.g. Switched to my hotspot</span>}
          <textarea
            ref={described}
            value={points}
            onChange={(e) => setPoints(e.target.value || BULLET)}
            onKeyDown={nextPoint}
            rows={6}
            aria-label="What happened, point by point"
            className="block w-full resize-none rounded-2xl bg-field px-4 py-3.5 text-[15px] leading-[22px] outline-none transition-colors focus:bg-hover"
          />
        </div>
        <p className="px-2 pt-1.5 text-[12px] text-muted">Enter starts the next point. The app&apos;s log of this moment goes with it.</p>

        <Group>
          Screenshots · {shots.length} of {MAX_SHOTS}
        </Group>
        <div className="flex flex-col gap-2">
          {shots.map((name, i) => (
            <div key={name} className="flex items-center rounded-[18px] bg-bar p-2.5">
              <button onClick={() => setViewing(name)} className="flex min-w-0 flex-1 items-center text-left">
                <Thumb name={name} className="h-16 w-24" />
                <span className="min-w-0 px-3.5">
                  <span className="block text-[15px] font-semibold">Screenshot {i + 1}</span>
                  <span className="block text-[13px] text-muted">Click to view</span>
                </span>
              </button>
              <button
                onClick={() => setShots((list) => list.filter((s) => s !== name))}
                aria-label={`Remove screenshot ${i + 1}`}
                className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover"
              >
                <CloseIcon size={18} />
              </button>
            </div>
          ))}
          {shots.length < MAX_SHOTS && (
            <AddRow icon={<ImageIcon size={20} />} onClick={() => picker.current?.click()} disabled={adding}>
              {adding ? "Adding…" : "Add a picture"}
            </AddRow>
          )}
        </div>
        <p className="px-2 pt-1.5 text-[12px] text-muted">A copied picture can be pasted here too.</p>
        <input
          ref={picker}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void attach(files);
          }}
        />

        <Group>Screen recording</Group>
        {video ? <VideoRow name={video} onRemove={() => setVideo(undefined)} /> : canRecord() && <AddRow icon={<VideoIcon size={20} />} onClick={() => void recordAgain()}>Record the window</AddRow>}
        <p className="px-2 pt-1.5 text-[12px] leading-[17px] text-muted">
          {video ? "To record again, remove this one first." : "Records only AirVite's window, up to half a minute, without sound. These screens step aside while it records; press Stop when you're done."}
        </p>
      </div>
      {viewing && <ShotViewer name={viewing} onClose={() => setViewing(undefined)} />}
    </Screen>
  );
}

const Group = ({ children }: { children: ReactNode }) => <p className="px-2 pb-2 pt-5 text-[13px] font-semibold text-muted">{children}</p>;

/** A way to add something, as a full-width card under what's been added. */
function AddRow({ icon, onClick, disabled = false, children }: { icon: ReactNode; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button onClick={onClick} disabled={disabled} className="flex h-14 w-full items-center gap-3 rounded-[18px] bg-bar px-4 text-[15px] font-medium text-chip-on-ink transition-colors hover:bg-hover disabled:opacity-40">
      {icon}
      {children}
    </button>
  );
}

/** The issue's recording, playable where it is, with a way to take it out. */
function VideoRow({ name, onRemove }: { name: string; onRemove: () => void }) {
  const url = useMedia(name);
  return (
    <div className="relative overflow-hidden rounded-[18px] bg-bar">
      {url ? <video src={url} controls aria-label="Screen recording" className="max-h-72 w-full" /> : <p className="flex h-24 items-center justify-center text-[14px] text-muted">Opening the recording…</p>}
      <button onClick={onRemove} aria-label="Remove the screen recording" className="absolute right-2 top-2 flex size-9 items-center justify-center rounded-full bg-foreground text-panel">
        <CloseIcon size={16} />
      </button>
    </div>
  );
}
