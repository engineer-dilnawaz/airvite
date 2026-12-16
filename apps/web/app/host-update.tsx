"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CloseIcon, FILLED_BUTTON, ICON_BUTTON, InstallIcon, Logo, RestartIcon, useEscape } from "./ui";
import { releasesSince } from "./whats-new";

/** Where an update is, as the host app reports it. */
export type UpdateState =
  | { phase: "idle" }
  | { phase: "available"; version: string }
  | { phase: "downloading"; version: string; received: number; total: number }
  | { phase: "ready"; version: string }
  | { phase: "failed"; version: string; message: string };

/** Where the host computer is: on a network, between two, or on none (see net-state.ts in the LAN server). */
export type HostNetwork = "local" | "switching" | "none";

/** The host app's clipboard history: whether it's recording, and what it has, newest first. */
export interface CopiedHistory {
  on: boolean;
  /** `autoShare`: matched a "share automatically" rule and still has to be shared. */
  /** `image`: a copied picture (its text is empty), with its file's checksum, to tell whether it's shared. */
  items: { id: string; text: string; at: number; autoShare?: true; image?: string; sha256?: string }[];
  settings: ClipboardSettings;
}

/** What to share as soon as it's copied, in plain words; the host app turns each into a pattern. */
export interface AutoShareRules {
  links: boolean;
  emails: boolean;
  phones: boolean;
  colors: boolean;
  words: string[];
}

export interface ClipboardSettings {
  on: boolean;
  keepBy: "days" | "count";
  keepDays: 7 | 15 | 30;
  keepItems: 200 | 500 | 1000;
  autoShare: AutoShareRules;
}

/** One issue written in Developer mode, as the host app keeps it. */
export interface DevIssue {
  id: string;
  title: string;
  points: string[];
  shots: string[];
  video?: string;
  at: number;
  uploaded: boolean;
  folder?: string;
  status?: string;
  fixedIn?: string;
  fixNote?: string;
  /** Only on issues from the website: the device's model, and its LANDrop name when it sent one. */
  device?: string;
  name?: string;
}

export interface DevState {
  on: boolean;
  issues: DevIssue[];
  uploading?: string;
  problem?: string;
}

/** A screenshot the host app kept: its name there, and a picture to show. */
export interface DevShot {
  name: string;
  url: string;
}

declare global {
  interface Window {
    /** Present only in the LANDrop app on the host computer, not in a browser. */
    landrop?: {
      notifications?: {
        get(): Promise<{ notifications: boolean; previews: boolean }>;
        set(change: { notifications?: boolean; previews?: boolean }): Promise<{ notifications: boolean; previews: boolean }>;
      };
      update?: {
        get(): Promise<UpdateState | undefined>;
        install(): Promise<void>;
        download(): Promise<void>;
        onState(listener: (state: UpdateState) => void): () => void;
        check(): Promise<{ latest?: string; offline?: true } | undefined>;
        auto(on?: boolean): Promise<boolean | undefined>;
      };
      app?: {
        info(): Promise<{ version: string; previous?: string; system?: string } | undefined>;
        seen(): Promise<void>;
      };
      /** What was copied on this computer, kept by the host app and private to its own window. */
      clipboard?: {
        get(): Promise<CopiedHistory | undefined>;
        configure(change: Partial<Omit<ClipboardSettings, "autoShare">> & { autoShare?: AutoShareRules }): Promise<void>;
        shared(id: string): Promise<void>;
        remove(id: string): Promise<void>;
        clear(): Promise<void>;
        onState(listener: (state: CopiedHistory) => void): () => void;
        /** A copied picture's bytes; older apps don't have it. */
        picture?(id: string): Promise<Uint8Array | undefined>;
        /** Puts a picture on this computer's clipboard; older apps don't have it. */
        writePicture?(data: Uint8Array): Promise<boolean>;
      };
      /** The Wi-Fi's name, on a Mac; "" while macOS hides it (no Location access), undefined where it can't be read. */
      wifi?: {
        name(): Promise<string | undefined>;
        openSettings(): Promise<void>;
      };
      /** This computer's own network, as the host sees it; older apps don't have it. */
      network?: {
        get(): Promise<HostNetwork | undefined>;
        onState(listener: (state: HostNetwork) => void): () => void;
      };
      /** Developer mode, in the host app's own window (see dev-mode.tsx); older apps don't have it. */
      dev?: {
        get(): Promise<DevState | undefined>;
        set(on: boolean): Promise<DevState | undefined>;
        capture(): Promise<DevShot | undefined>;
        attach(bytes: Uint8Array): Promise<DevShot | undefined>;
        shot(name: string): Promise<string | undefined>;
        /** Words saying why it can't be kept (too big to send), or nothing once it's kept. */
        save(issue: { id?: string; title: string; points: string[]; shots: string[]; video?: string }): Promise<string | undefined>;
        /** The window as it is now, a JPEG, for a screen recording. */
        frame(): Promise<Uint8Array | undefined>;
        /** Keeps a screen recording; its name, or nothing when it's too big. */
        keepVideo(bytes: Uint8Array): Promise<string | undefined>;
        video(name: string): Promise<Uint8Array | undefined>;
        discard(names: string[]): Promise<void>;
        remove(id: string): Promise<void>;
        retry(): Promise<void>;
        /** Every device's issues on the website, newest first; screenshots and recordings are repo paths. Older apps don't have it. */
        shared?(): Promise<DevIssue[] | undefined>;
        /** One of those repo paths' bytes, fetched by the host app. */
        remote?(path: string): Promise<Uint8Array | undefined>;
        error(error: { message: string; stack?: string }): Promise<void>;
        onState(listener: (state: DevState) => void): () => void;
      };
      /** What the host app keeps besides the chats: its clipboard history and its cache. */
      storage?: {
        get(): Promise<{ clipboard: number; cache: number } | undefined>;
        clearCache(): Promise<void>;
      };
    };
  }
}

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Dev only: `?update=downloading` or `?update=ready` shows the bar in a browser, where there is no host app. */
function previewState(): UpdateState | undefined {
  if (process.env.NODE_ENV === "production") return undefined;
  const which = new URLSearchParams(location.search).get("update");
  if (which === "available") return { phase: "available", version: "0.2.5" };
  if (which === "downloading") return { phase: "downloading", version: "0.2.5", received: 56_000_000, total: 133_000_000 };
  if (which === "ready") return { phase: "ready", version: "0.2.5" };
  return undefined;
}

/** A strip across the top of the window while a new version downloads, and once it's ready to restart into. */
export function UpdateBar() {
  const [state, setState] = useState<UpdateState>({ phase: "idle" });
  useEffect(() => {
    const preview = previewState();
    if (preview) return setState(preview);
    const update = window.landrop?.update;
    if (!update) return;
    void update.get().then((current) => current && setState(current));
    return update.onState(setState);
  }, []);
  if (state.phase !== "available" && state.phase !== "downloading" && state.phase !== "ready") return null;

  const available = state.phase === "available";
  const downloading = state.phase === "downloading";
  const ready = state.phase === "ready";
  const percent = downloading && state.total ? Math.min(100, Math.round((state.received / state.total) * 100)) : 0;
  const BUTTON = `${FILLED_BUTTON} flex items-center gap-1.5 !px-3.5 !py-1.5`;
  return (
    <div role="status" className="page-in mx-3 mt-[max(0.75rem,env(safe-area-inset-top))] mb-1 shrink-0 rounded-2xl bg-chip-on px-3 py-2.5">
      <div className="flex items-center gap-3">
        <span aria-hidden className={`relative flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-fill text-white `}>
          {available && <span className="update-ripple absolute inset-0 rounded-full bg-accent-fill" />}
          <span className={`relative ${downloading ? "update-bob" : ""}`}>
            <InstallIcon size={20} />
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium leading-5">
            {available ? `LANDrop ${state.version} is available` : downloading ? `Downloading LANDrop ${state.version}` : `LANDrop ${state.version} is ready`}
          </p>
          <p className="truncate text-[12px] leading-4 tabular-nums text-chip-on-ink">
            {available
              ? "Download it here, then restart into it"
              : downloading
                ? state.total
                  ? `${percent}% · ${megabytes(state.received)} of ${megabytes(state.total)}`
                  : megabytes(state.received)
                : "Restart now, or it updates the next time LANDrop opens"}
          </p>
        </div>
        {available && (
          <button onClick={() => void window.landrop?.update?.download()} className={BUTTON}>
            <InstallIcon size={16} />
            Update
          </button>
        )}
        {ready && (
          <button onClick={() => void window.landrop?.update?.install()} className={BUTTON}>
            <RestartIcon size={16} />
            Restart
          </button>
        )}
      </div>
      {downloading && (
        <div
          role="progressbar"
          aria-label="Download progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="mt-2.5 h-2 overflow-hidden rounded-full bg-accent-fill/25"
        >
          <div className="update-fill h-full rounded-full bg-accent-fill transition-[width] duration-300 ease-linear" style={{ width: `${Math.max(percent, 3)}%` }} />
        </div>
      )}
    </div>
  );
}

/** The first launch after an update: what changed, with something to try for each thing. */
export function WhatsNew() {
  const [shown, setShown] = useState<ReturnType<typeof releasesSince>>();
  useEffect(() => {
    void window.landrop?.app?.info().then((info) => {
      if (!info?.previous) return;
      const releases = releasesSince(info.previous, info.version);
      if (releases.length) setShown(releases);
      // Nothing to show for this version: remember it, so the next update compares from here.
      else void window.landrop?.app?.seen();
    });
  }, []);
  if (!shown) return null;
  const close = () => {
    setShown(undefined);
    void window.landrop?.app?.seen();
  };
  return <ReleaseNotes releases={shown} onClose={close} />;
}

/**
 * What changed, full screen and easy to take in at a glance: every new thing as a numbered card in a
 * grid, with what it does and how to try it. A page of its own, never text over a blurred app.
 * `current` opens it from Settings for the version already running, rather than right after an update.
 */
export function ReleaseNotes({ releases, current, onClose }: { releases: ReturnType<typeof releasesSince>; current?: boolean; onClose: () => void }) {
  useEscape(onClose);
  const count = releases.reduce((n, r) => n + r.features.length, 0);
  const newest = releases[0].version;
  /** Numbering runs on across versions: how many features come before each release's first. */
  const before = releases.map((_, i) => releases.slice(0, i).reduce((n, r) => n + r.features.length, 0));
  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby="whats-new-title" className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      <header className="flex shrink-0 items-center gap-3 bg-bar px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-8 md:py-3">
        <span className="text-accent">
          <Logo size={28} />
        </span>
        <p className="flex-1 text-[15px] font-medium">LANDrop {newest}</p>
        <button onClick={onClose} className={ICON_BUTTON} aria-label="Close" title="Close">
          <CloseIcon />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl px-5 pb-10 pt-8 md:px-8 md:pt-12">
          <span className="inline-flex rounded-full bg-chip-on px-3 py-1 text-[13px] font-medium text-chip-on-ink">{current ? "This version" : "Just updated"}</span>
          <h1 id="whats-new-title" className="mt-3 text-[30px] font-semibold leading-tight tracking-tight md:text-[40px]">
            What&rsquo;s new in LANDrop{current && ` ${newest}`}
          </h1>
          <p className="mt-2 max-w-2xl text-[16px] leading-relaxed text-muted">
            {count === 1 ? "One new thing" : `${count} new things`} {current ? "in this version" : "since the version you had"}. Here&rsquo;s what each one does, and how to try it.
          </p>

          {/* Everything at a glance: each title jumps to its card. */}
          {count > 3 && (
            <nav aria-label="At a glance" className="mt-6 rounded-2xl bg-field p-3">
              <ol className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
                {releases.flatMap((release, r) =>
                  release.features.map((feature, i) => {
                    const number = before[r] + i + 1;
                    return (
                      <li key={feature.title}>
                        <button
                          onClick={() => {
                            const card = document.getElementById(`whats-new-${number}`);
                            card?.scrollIntoView({ block: "center", behavior: "smooth" });
                            card?.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 700, delay: 250 });
                          }}
                          className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-[14.5px] hover:bg-hover"
                        >
                          <span aria-hidden className="w-5 shrink-0 text-right text-[13px] font-semibold tabular-nums text-chip-on-ink">
                            {number}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{feature.title}</span>
                        </button>
                      </li>
                    );
                  }),
                )}
              </ol>
            </nav>
          )}

          {releases.map((release, r) => (
            <section key={release.version} aria-label={`Version ${release.version}`} className="mt-8">
              {releases.length > 1 && <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-muted">Version {release.version}</h2>}
              <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {release.features.map((feature, i) => {
                  const number = before[r] + i + 1;
                  return (
                    <li key={feature.title} id={`whats-new-${number}`} className="flex flex-col rounded-2xl bg-field p-5">
                      <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-accent-fill text-[14px] font-semibold text-white">
                        {number}
                      </span>
                      <h3 className="mt-3 text-[17px] font-semibold leading-snug">{feature.title}</h3>
                      <p className="mt-1.5 flex-1 text-[14.5px] leading-relaxed text-muted">{feature.description}</p>
                      <p className="mt-4 rounded-xl bg-chip-on px-3 py-2.5 text-[13.5px] leading-snug text-chip-on-ink">
                        <span className="font-semibold">Try it: </span>
                        {feature.tryIt}
                      </p>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      </div>

      <footer className="flex shrink-0 justify-end bg-bar px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 md:px-8">
        <button onClick={onClose} className={FILLED_BUTTON} autoFocus>
          Got it
        </button>
      </footer>
    </div>,
    document.body,
  );
}
