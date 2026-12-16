"use client";

import { useEffect, useRef, useState } from "react";
import type { DevIssue, DevShot, DevState } from "./host-update";
import { CloseIcon, FILLED_BUTTON, ImageIcon, NewChatIcon, Sheet, TEXT_BUTTON, VideoIcon } from "./ui";

const MAX_SHOTS = 6;
const VIDEO_TYPE = "video/mp4;codecs=avc1";
/** A minute at this rate is about 1.5 MB, under the 2 MB the website takes for a recording. */
const RECORD_SECONDS = 60;

type Dev = NonNullable<NonNullable<Window["landrop"]>["dev"]>;

/**
 * Records the window as an MP4 from its own pictures, five a second, until stopped or a minute is up. The host app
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
    while (!stopped && Date.now() - started < RECORD_SECONDS * 1000) {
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
          recorder = new MediaRecorder(stream, { mimeType: VIDEO_TYPE, videoBitsPerSecond: 200_000 });
          recorder.ondataavailable = (e) => void (e.data.size && parts.push(e.data));
          recorder.start(1000);
        }
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        track?.requestFrame();
      }
      onSeconds(Math.floor((Date.now() - started) / 1000));
      await new Promise((next) => setTimeout(next, Math.max(0, 200 - (Date.now() - at))));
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

/** Where an issue is, in a few words. */
function statusOf(issue: DevIssue, uploading?: string): { text: string; done?: boolean } {
  if (issue.status === "fixed") {
    const release = (issue.fixedIn ?? "").replace("(not out yet)", "").trim();
    return { text: release ? `Fixed · ${release}` : "Fixed", done: true };
  }
  if (issue.status === "partly") return { text: "Partly fixed", done: true };
  if (issue.status === "closed") return { text: "Closed", done: true };
  if (issue.id === uploading) return { text: "Sending…" };
  return { text: issue.uploaded ? "Sent" : "Waiting to send" };
}

const day = (at: number) => new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * Developer mode's floating button in the laptop's window, as on the Android app: it takes a picture of the window and
 * opens the issues, to write one down with it. While Developer mode is on, the window's own errors are written down too.
 */
export function DevBubble() {
  const state = useDevMode();
  const on = !!state?.on;
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const [shot, setShot] = useState<DevShot>();
  const [editing, setEditing] = useState<DevIssue | "new">();
  const [recording, setRecording] = useState<{ stop: () => void; seconds: number }>();
  const [video, setVideo] = useState<DevShot>();
  const [note, setNote] = useState<string>();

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

  if (!state?.on) return null;
  const dev = window.landrop?.dev;
  const waiting = state.issues.filter((i) => !i.uploaded).length;

  const capture = async () => {
    // Two frames without the button, then the window's picture.
    setHidden(true);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const taken = await dev?.capture().catch(() => undefined);
    setHidden(false);
    setShot(taken);
    setOpen(true);
  };
  const record = () => {
    if (!dev) return;
    setNote(undefined);
    setOpen(false);
    const recorder = recordWindow(dev, (seconds) => setRecording((now) => now && { ...now, seconds }));
    setRecording({ stop: recorder.stop, seconds: 0 });
    void recorder.done.then(async (blob) => {
      const name = blob && (await dev.keepVideo(new Uint8Array(await blob.arrayBuffer())).catch(() => undefined));
      if (blob && name) setVideo({ name, url: URL.createObjectURL(blob) });
      else setNote(blob ? "The recording was too big to send. Try a shorter one." : "Couldn't record the window.");
      setRecording(undefined);
      setOpen(true);
    });
  };
  const dropVideo = () => {
    if (!video) return;
    void dev?.discard([video.name]).catch(() => {});
    URL.revokeObjectURL(video.url);
    setVideo(undefined);
  };
  const close = () => {
    if (shot) void dev?.discard([shot.name]).catch(() => {});
    dropVideo();
    setNote(undefined);
    setShot(undefined);
    setEditing(undefined);
    setOpen(false);
  };

  return (
    <>
      {recording && (
        <button
          onClick={recording.stop}
          aria-label="Stop recording"
          className="fixed right-3 top-[38%] z-40 flex h-12 items-center gap-2 rounded-full bg-foreground px-4 text-panel transition-transform active:scale-95"
        >
          <span className="size-2.5 animate-pulse rounded-full bg-danger" />
          <span className="text-[14px] font-semibold tabular-nums">Stop · {clock(recording.seconds)}</span>
        </button>
      )}
      {!hidden && !open && !recording && (
        <button
          onClick={() => void capture()}
          aria-label={waiting ? `Write an issue (${waiting} waiting to send)` : "Write an issue"}
          title="Developer mode: write an issue"
          className="fixed right-3 top-[38%] z-40 flex h-12 min-w-12 items-center justify-center gap-1.5 rounded-full bg-foreground px-3.5 text-panel transition-transform active:scale-95"
        >
          <NewChatIcon size={22} />
          {waiting > 0 && <span className="text-[14px] font-semibold tabular-nums">{waiting}</span>}
        </button>
      )}
      {open &&
        (editing ? (
          <IssueEditor
            issue={editing === "new" ? undefined : editing}
            firstShot={editing === "new" ? shot : undefined}
            firstVideo={editing === "new" ? video : undefined}
            onDone={(usedShot, usedVideo) => {
              if (usedShot) setShot(undefined);
              if (usedVideo) setVideo(undefined);
              setEditing(undefined);
            }}
          />
        ) : (
          <Sheet label="Developer mode issues" onClose={close}>
            <div className="flex items-center gap-3 px-6 pb-2 pt-3">
              <h2 className="flex-1 text-[18px] font-semibold">Issues</h2>
              <button onClick={close} aria-label="Close" className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-hover">
                <CloseIcon size={20} />
              </button>
            </div>
            {state.problem && (
              <p className="px-6 pb-2 text-[13px] text-danger">
                {state.problem}{" "}
                <button onClick={() => void dev?.retry()} className="font-medium underline">
                  Try now
                </button>
              </p>
            )}
            <div className="px-6 pb-3">
              <button onClick={() => setEditing("new")} className={`${FILLED_BUTTON} w-full`}>
                Write an issue{video ? " with this recording" : shot ? " with this screenshot" : ""}
              </button>
              {video ? (
                <video src={video.url} controls className="mt-3 max-h-48 w-full rounded-xl bg-field" />
              ) : (
                shot && <img src={shot.url} alt="The window as it was" className="mt-3 max-h-40 w-full rounded-xl bg-field object-contain" />
              )}
              {note && <p className="pt-2 text-[13px] text-danger">{note}</p>}
              {canRecord() && (
                <button onClick={record} className={`${TEXT_BUTTON} mt-1 flex w-full items-center justify-center gap-2`}>
                  <VideoIcon size={20} />
                  {video ? "Record again" : "Record the window (up to a minute)"}
                </button>
              )}
            </div>
            {state.issues.length === 0 ? (
              <p className="px-6 py-4 text-center text-[14px] text-muted">No issues yet. Crashes are written down here on their own.</p>
            ) : (
              <ul>
                {state.issues.map((issue) => {
                  const status = statusOf(issue, state.uploading);
                  return (
                    <li key={issue.id}>
                      <button onClick={() => setEditing(issue)} className="flex w-full flex-col gap-0.5 px-6 py-3 text-left hover:bg-hover">
                        <span className="line-clamp-2 text-[15px] font-medium">{issue.title}</span>
                        <span className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                          <span>{day(issue.at)}</span>
                          {issue.shots.length > 0 && <span>· {issue.shots.length === 1 ? "1 screenshot" : `${issue.shots.length} screenshots`}</span>}
                          {issue.video && <span>· recording</span>}
                          <span className={status.done ? "rounded-full bg-chip-on px-2 py-0.5 font-medium text-chip-on-ink" : ""}>· {status.text}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Sheet>
        ))}
    </>
  );
}

/** Writing an issue, or changing one: a title, what happened line by line, and screenshots. Save sends it. */
function IssueEditor({ issue, firstShot, firstVideo, onDone }: { issue?: DevIssue; firstShot?: DevShot; firstVideo?: DevShot; onDone: (usedShot: boolean, usedVideo: boolean) => void }) {
  const dev = window.landrop?.dev;
  const [title, setTitle] = useState(issue?.title ?? "");
  const [points, setPoints] = useState(issue?.points.join("\n") ?? "");
  const [shots, setShots] = useState<DevShot[]>(issue ? issue.shots.map((name) => ({ name, url: "" })) : firstShot ? [firstShot] : []);
  const [video, setVideo] = useState<DevShot | undefined>(issue?.video ? { name: issue.video, url: "" } : firstVideo);
  const [problem, setProblem] = useState<string>();
  const [adding, setAdding] = useState(false);
  /** Pictures added while this was open: dropped again if it's cancelled. */
  const added = useRef<string[]>([]);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // An issue's own screenshots load after it opens, so it opens at once.
    if (!issue || !dev) return;
    let live = true;
    for (const name of issue.shots) {
      void dev
        .shot(name)
        .then((url) => live && url && setShots((list) => list.map((s) => (s.name === name ? { name, url } : s))))
        .catch(() => {});
    }
    let url = "";
    if (issue.video)
      void dev
        .video(issue.video)
        .then((bytes) => {
          if (!live || !bytes) return;
          url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "video/mp4" }));
          setVideo((v) => v && { ...v, url });
        })
        .catch(() => {});
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [issue, dev]);

  const attach = async (files: FileList | null) => {
    if (!files || !dev) return;
    setAdding(true);
    for (const file of Array.from(files).slice(0, MAX_SHOTS - shots.length)) {
      const kept = await dev.attach(new Uint8Array(await file.arrayBuffer())).catch(() => undefined);
      if (kept) {
        added.current.push(kept.name);
        setShots((list) => [...list, kept].slice(0, MAX_SHOTS));
      }
    }
    setAdding(false);
  };
  const keptNames = shots.map((s) => s.name);
  const save = async () => {
    const said = await dev?.save({ id: issue?.id, title, points: points.split("\n"), shots: keptNames, video: video?.name }).catch(() => undefined);
    if (said) return setProblem(said);
    onDone(!!firstShot && keptNames.includes(firstShot.name), !!firstVideo && video?.name === firstVideo.name);
  };
  const cancel = () => {
    void dev?.discard(added.current).catch(() => {});
    onDone(false, false);
  };
  const remove = () => {
    if (!issue) return;
    void dev?.remove(issue.id).catch(() => {});
    onDone(false, false);
  };

  return (
    <Sheet label={issue ? "Change the issue" : "Write an issue"} onClose={cancel}>
      <div className="px-6 pt-3">
        <h2 className="pb-3 text-[18px] font-semibold">{issue ? "Change the issue" : "Write an issue"}</h2>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
          autoFocus
          aria-label="Title"
          placeholder="What went wrong, in a line"
          className="h-12 w-full rounded-2xl bg-field px-4 text-[16px] outline-none transition-colors placeholder:text-muted focus:bg-hover"
        />
        <textarea
          value={points}
          onChange={(e) => setPoints(e.target.value)}
          rows={5}
          aria-label="What happened, point by point"
          placeholder="What happened, one point a line"
          className="mt-3 w-full resize-none rounded-2xl bg-field p-4 text-[15px] outline-none transition-colors placeholder:text-muted focus:bg-hover"
        />
        <p className="pt-1 text-[12px] text-muted">Each line is a point. The log of this moment goes with it.</p>
        {shots.length > 0 && (
          <div className="mt-3 grid grid-cols-3 gap-2">
            {shots.map((s, i) => (
              <div key={s.name} className="relative aspect-[4/3] overflow-hidden rounded-xl bg-field">
                {s.url && <img src={s.url} alt={`Screenshot ${i + 1}`} className="size-full object-cover" />}
                <button
                  onClick={() => setShots((list) => list.filter((x) => x.name !== s.name))}
                  aria-label={`Remove screenshot ${i + 1}`}
                  className="absolute right-1 top-1 flex size-7 items-center justify-center rounded-full bg-foreground text-panel"
                >
                  <CloseIcon size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
        {video && (
          <div className="relative mt-3 overflow-hidden rounded-xl bg-field">
            {video.url && <video src={video.url} controls aria-label="Screen recording" className="max-h-48 w-full" />}
            <button
              onClick={() => setVideo(undefined)}
              aria-label="Remove the screen recording"
              className="absolute right-1 top-1 flex size-7 items-center justify-center rounded-full bg-foreground text-panel"
            >
              <CloseIcon size={16} />
            </button>
          </div>
        )}
        {shots.length < MAX_SHOTS && (
          <button onClick={() => picker.current?.click()} disabled={adding} className={`${TEXT_BUTTON} mt-2 flex items-center gap-2 !px-0`}>
            <ImageIcon size={20} />
            {adding ? "Adding…" : "Add a picture"}
          </button>
        )}
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => void attach(e.target.files).then(() => (e.target.value = ""))} />
      </div>
      <div className="mt-4 flex flex-col gap-1 px-6">
        {problem && <p className="pb-1 text-[13px] text-danger">{problem}</p>}
        <button onClick={() => void save()} disabled={!title.trim() || adding} className={`${FILLED_BUTTON} w-full`}>
          {issue ? "Save" : "Save and send"}
        </button>
        <button onClick={cancel} className={`${TEXT_BUTTON} w-full`}>
          Cancel
        </button>
        {issue && (
          <button onClick={remove} className={`${TEXT_BUTTON} w-full !text-danger`}>
            Delete from this computer
          </button>
        )}
      </div>
    </Sheet>
  );
}
