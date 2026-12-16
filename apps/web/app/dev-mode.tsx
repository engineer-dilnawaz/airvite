"use client";

import { useEffect, useRef, useState } from "react";
import type { DevIssue, DevShot, DevState } from "./host-update";
import { CloseIcon, FILLED_BUTTON, ImageIcon, NewChatIcon, Sheet, TEXT_BUTTON } from "./ui";

const MAX_SHOTS = 6;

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
  const close = () => {
    if (shot) void dev?.discard([shot.name]).catch(() => {});
    setShot(undefined);
    setEditing(undefined);
    setOpen(false);
  };

  return (
    <>
      {!hidden && !open && (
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
            onDone={(usedShot) => {
              if (usedShot) setShot(undefined);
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
                Write an issue{shot ? " with this screenshot" : ""}
              </button>
              {shot && <img src={shot.url} alt="The window as it was" className="mt-3 max-h-40 w-full rounded-xl bg-field object-contain" />}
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
function IssueEditor({ issue, firstShot, onDone }: { issue?: DevIssue; firstShot?: DevShot; onDone: (usedShot: boolean) => void }) {
  const dev = window.landrop?.dev;
  const [title, setTitle] = useState(issue?.title ?? "");
  const [points, setPoints] = useState(issue?.points.join("\n") ?? "");
  const [shots, setShots] = useState<DevShot[]>(issue ? issue.shots.map((name) => ({ name, url: "" })) : firstShot ? [firstShot] : []);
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
    return () => void (live = false);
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
  const save = () => {
    void dev?.save({ id: issue?.id, title, points: points.split("\n"), shots: keptNames }).catch(() => {});
    onDone(!!firstShot && keptNames.includes(firstShot.name));
  };
  const cancel = () => {
    void dev?.discard(added.current).catch(() => {});
    onDone(false);
  };
  const remove = () => {
    if (!issue) return;
    void dev?.remove(issue.id).catch(() => {});
    onDone(false);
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
        {shots.length < MAX_SHOTS && (
          <button onClick={() => picker.current?.click()} disabled={adding} className={`${TEXT_BUTTON} mt-2 flex items-center gap-2 !px-0`}>
            <ImageIcon size={20} />
            {adding ? "Adding…" : "Add a picture"}
          </button>
        )}
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => void attach(e.target.files).then(() => (e.target.value = ""))} />
      </div>
      <div className="mt-4 flex flex-col gap-1 px-6">
        <button onClick={save} disabled={!title.trim() || adding} className={`${FILLED_BUTTON} w-full`}>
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
