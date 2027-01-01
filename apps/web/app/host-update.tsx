"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ClipboardText, Folder2, Gallery, type Icon, Lock1, MagicStar, MessageQuestion, Messages1, Microphone2, People, Refresh, Scan, Wifi } from "iconsax-react";
import { BackIcon, CloseIcon, FILLED_BUTTON, ICON_BUTTON, InstallIcon, Logo, RestartIcon, useEscape } from "./ui";
import { forLaptop, RELEASES, releasesSince } from "./whats-new";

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
  /** A development build: Developer mode can fill the app with test data and take it out. */
  testData?: boolean;
}

/** A screenshot the host app kept: its name there, and a picture to show. */
export interface DevShot {
  name: string;
  url: string;
}

/** Which kinds of notification the host app shows as banners (the desktop app's own copy is in its notices.ts). */
export interface NotifyAbout {
  messages: boolean;
  mentions: boolean;
  lounge: boolean;
  clipboard: boolean;
  pairing: boolean;
  groups: boolean;
}

export interface WindowMode {
  phone: boolean;
  onTop: boolean;
}

declare global {
  interface Window {
    /** Present only in the LANDrop app on the host computer, not in a browser. */
    landrop?: {
      /** A problem the app hit, told in this window while it shows (problem-sheet.tsx); `report` sends it on. */
      problems?: {
        onShow(listener: (problem: { id: string; message: string; detail: string }) => void): () => void;
        report(id: string): Promise<boolean>;
        diskFull?(): Promise<boolean>;
        onDiskFull?(listener: (full: boolean) => void): () => void;
      };
      /** The chat window's phone mode and Keep on top. */
      window?: {
        get(): Promise<WindowMode | undefined>;
        set(change: Partial<WindowMode>): Promise<WindowMode | undefined>;
        onMode(listener: (mode: WindowMode) => void): () => void;
      };
      notifications?: {
        get(): Promise<{ notifications: boolean; previews: boolean; about: NotifyAbout }>;
        set(change: { notifications?: boolean; previews?: boolean; about?: Partial<NotifyAbout> }): Promise<{ notifications: boolean; previews: boolean; about: NotifyAbout }>;
      };
      update?: {
        get(): Promise<UpdateState | undefined>;
        install(): Promise<void>;
        download(): Promise<void>;
        onState(listener: (state: UpdateState) => void): () => void;
        check(): Promise<{ latest?: string; offline?: true } | undefined>;
        auto(on?: boolean): Promise<boolean | undefined>;
      };
      /** Where a file picked in this window is on this computer; empty for one that isn't a file there. */
      files?: { path(file: File): string; keep?(data: Uint8Array, name: string): Promise<string | undefined>; forget?(path: string): Promise<void> };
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
        /** Records what this window just put on the clipboard, even when it was there already; older apps don't have it. */
        copied?(): Promise<void>;
      };
      /** A HEIC or HEIF photo as a JPEG no longer than `side`, made by the computer; older apps don't have it. */
      picture?: {
        jpeg(bytes: Uint8Array, side: number): Promise<Uint8Array | undefined>;
      };
      /** This computer's own network, as the host sees it; older apps don't have it. */
      network?: {
        get(): Promise<HostNetwork | undefined>;
        onState(listener: (state: HostNetwork) => void): () => void;
      };
      /** Whether macOS tells LANDrop the Wi-Fi's name (it needs Location access), and asking for it; Macs only, newer apps only. */
      wifi?: {
        location(): Promise<"allowed" | "denied" | "ask" | "off" | undefined>;
        ask(): Promise<"allowed" | "denied" | "ask" | "off" | undefined>;
      };
      /** Developer mode, in the host app's own window (see dev-mode.tsx); older apps don't have it. */
      dev?: {
        get(): Promise<DevState | undefined>;
        set(on: boolean): Promise<DevState | undefined>;
        capture(): Promise<DevShot | undefined>;
        attach(bytes: Uint8Array): Promise<DevShot | undefined>;
        shot(name: string): Promise<string | undefined>;
        /** A screenshot at full size, to open full screen, where `shot` gives a small one for lists (a browser guest's page). */
        fullShot?(name: string): Promise<string | undefined>;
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
        /** Development builds: adds the test data (true) or takes it out; what to tell the user. */
        testData?(fill: boolean): Promise<string | undefined>;
        /** Every device's issues on the website, newest first; screenshots and recordings are repo paths. Older apps don't have it. */
        shared?(): Promise<DevIssue[] | undefined>;
        /** One of those repo paths' bytes, fetched by the host app. */
        remote?(path: string): Promise<Uint8Array | undefined>;
        error(error: { message: string; stack?: string }): Promise<void>;
        onState(listener: (state: DevState) => void): () => void;
      };
      /** Files sent to AirVite from Finder's Open With or Windows' Send to, each fetched from its url. Older apps don't have it. */
      share?: {
        /** `path`: where the file is on this computer, for a share link (newer apps). */
        take(): Promise<{ url: string; name: string; size: number; path?: string }[]>;
        onFiles(listener: () => void): () => void;
      };
      /** What the host app keeps besides the chats: its clipboard history and its cache. */
      storage?: {
        get(): Promise<{ clipboard: number; cache: number } | undefined>;
        clearCache(): Promise<void>;
        /** Nothing when it's done; why not when the owner didn't confirm it's them, or couldn't be asked. */
        clearLounge?(): Promise<"cancelled" | "failed" | undefined | void>;
        clearContent?(): Promise<"cancelled" | "failed" | undefined | void>;
        /** Before files are deleted: nothing once the owner confirms it's them (or there's nothing to ask with); else why not. */
        confirmDelete?(): Promise<"cancelled" | "failed" | undefined | void>;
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
            {available ? `AirVite ${state.version} is available` : downloading ? `Downloading AirVite ${state.version}` : `AirVite ${state.version} is ready`}
          </p>
          <p className="truncate text-[12px] leading-4 tabular-nums text-chip-on-ink">
            {available
              ? "Download it here, then restart into it"
              : downloading
                ? state.total
                  ? `${percent}% · ${megabytes(state.received)} of ${megabytes(state.total)}`
                  : megabytes(state.received)
                : "Restart now, or it updates the next time AirVite opens"}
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
    // Dev only: `?whatsnew` shows the last two releases' notes in a browser, where there is no host app.
    if (process.env.NODE_ENV !== "production" && new URLSearchParams(location.search).has("whatsnew")) return setShown(RELEASES.slice(0, 2).map(forLaptop));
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

/** An icon and colour for a new thing, from words in its name, so the list reads at a glance (as on Android). */
function noteIcon(title: string): { Icon: Icon; tint: string } {
  const t = title.toLowerCase();
  const has = (...words: string[]) => words.some((w) => t.includes(w));
  if (has("mention", "group", "people")) return { Icon: People, tint: "#7c3aed" };
  if (has("clipboard", "cop")) return { Icon: ClipboardText, tint: "#2563eb" };
  if (has("wi-fi", "network", "hotspot")) return { Icon: Wifi, tint: "#059669" };
  if (has("developer", "issue", "feedback", "crash")) return { Icon: MessageQuestion, tint: "#ea580c" };
  if (has("typing", "chat", "message", "reply")) return { Icon: Messages1, tint: "#0d9488" };
  if (has("photo", "picture", "image", "album", "video")) return { Icon: Gallery, tint: "#db2777" };
  if (has("file", "pdf", "download")) return { Icon: Folder2, tint: "#d97706" };
  if (has("voice", "record")) return { Icon: Microphone2, tint: "#dc2626" };
  if (has("pair", "private", "lock", "secure")) return { Icon: Lock1, tint: "#4f46e5" };
  if (has("update")) return { Icon: Refresh, tint: "#65a30d" };
  if (has("scan", "qr", "camera")) return { Icon: Scan, tint: "#0891b2" };
  return { Icon: MagicStar, tint: "#d97706" };
}

function NoteIcon({ title, big }: { title: string; big?: boolean }) {
  const { Icon, tint } = noteIcon(title);
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center ${big ? "size-16 rounded-[20px]" : "size-10 rounded-xl"}`}
      style={{ background: `color-mix(in srgb, ${tint} 16%, transparent)`, color: tint }}
    >
      <Icon size={big ? 32 : 21} variant="Bulk" color="currentColor" />
    </span>
  );
}

/**
 * What changed, full screen: the new things by name down the side, each with its own icon, and the one picked
 * shown large beside them with what it does and how to try it. On a narrow window the list comes first and a
 * thing opens over it. Up and down arrows move through them. `current` opens it from Settings for the version
 * already running, rather than right after an update.
 */
export function ReleaseNotes({ releases, current, onClose }: { releases: ReturnType<typeof releasesSince>; current?: boolean; onClose: () => void }) {
  const features = releases.flatMap((release) => release.features.map((feature) => ({ ...feature, version: release.version })));
  const [picked, setPicked] = useState(0);
  /** Narrow windows only: a thing is open over the list. */
  const [open, setOpen] = useState(false);
  useEscape(() => (open && matchMedia("(max-width: 767px)").matches ? setOpen(false) : onClose()));
  useEffect(() => {
    const move = (e: KeyboardEvent) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      setPicked((i) => Math.min(features.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1))));
    };
    window.addEventListener("keydown", move);
    return () => window.removeEventListener("keydown", move);
  }, [features.length]);
  const feature = features[Math.min(picked, features.length - 1)];
  if (!feature) return null;
  const newest = releases[0].version;
  const last = picked === features.length - 1;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby="whats-new-title" className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      <header className="flex shrink-0 items-center gap-3 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] md:px-6">
        {open ? (
          <button onClick={() => setOpen(false)} className={`${ICON_BUTTON} md:hidden`} aria-label="All new things" title="All new things">
            <BackIcon />
          </button>
        ) : (
          <span className="text-accent">
            <Logo size={28} />
          </span>
        )}
        <div className={`min-w-0 flex-1 ${open ? "max-md:invisible" : ""}`}>
          <h1 id="whats-new-title" className="text-[20px] font-semibold leading-tight">
            What&rsquo;s new
          </h1>
          <p className="text-[13px] text-muted">
            {current ? `AirVite ${newest}` : `Just updated to ${newest}`} · {features.length === 1 ? "1 new thing" : `${features.length.toLocaleString()} new things`}
          </p>
        </div>
        <button onClick={onClose} className={ICON_BUTTON} aria-label="Close" title="Close">
          <CloseIcon />
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav aria-label="New things" className={`min-h-0 overflow-y-auto px-3 pb-4 md:block md:w-80 md:shrink-0 lg:w-96 ${open ? "hidden" : "w-full"}`}>
          {releases.map((release) => (
            <div key={release.version}>
              {releases.length > 1 && <p className="px-3 pb-1 pt-4 text-[12px] font-semibold uppercase tracking-wide text-muted">Version {release.version}</p>}
              <ul>
                {release.features.map((f) => {
                  const i = features.findIndex((x) => x.title === f.title && x.version === release.version);
                  return (
                    <li key={f.title}>
                      <button
                        onClick={() => {
                          setPicked(i);
                          setOpen(true);
                        }}
                        aria-current={i === picked}
                        className={`flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition-colors hover:bg-hover ${i === picked ? "md:bg-field" : ""}`}
                      >
                        <NoteIcon title={f.title} />
                        <span className="min-w-0 flex-1 text-[14.5px] font-medium leading-snug">{f.title}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <article key={picked} className={`page-in min-h-0 flex-1 overflow-y-auto px-5 pb-8 pt-4 md:block md:px-12 md:pt-10 ${open ? "" : "hidden"}`}>
          <div className="max-w-xl">
            <NoteIcon title={feature.title} big />
            {releases.length > 1 && <p className="mt-5 text-[13px] font-medium text-muted">Version {feature.version}</p>}
            <h2 className={`${releases.length > 1 ? "mt-1" : "mt-5"} text-[28px] font-semibold leading-tight tracking-tight`}>{feature.title}</h2>
            <p className="mt-3 text-[16px] leading-relaxed text-muted">{feature.description}</p>
            <div className="mt-6 flex items-start gap-3 rounded-2xl bg-chip-on p-4 text-chip-on-ink">
              <MagicStar size={20} variant="Bold" color="currentColor" className="mt-0.5 shrink-0" aria-hidden />
              <p className="text-[14.5px] leading-snug">
                <span className="font-semibold">Try it </span>
                {feature.tryIt}
              </p>
            </div>
          </div>
        </article>
      </div>

      <footer className="flex shrink-0 items-center justify-end gap-2 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 md:px-6">
        {features.length > 1 && (
          <span className={`mr-auto text-[13px] tabular-nums text-muted ${open ? "" : "max-md:hidden"}`}>
            {(picked + 1).toLocaleString()} of {features.length.toLocaleString()}
          </span>
        )}
        {!last && (
          <button onClick={() => setPicked(picked + 1)} className={`rounded-full px-4 py-2 text-[14px] font-semibold text-chip-on-ink hover:bg-hover ${open ? "" : "max-md:hidden"}`}>
            Next
          </button>
        )}
        <button onClick={onClose} className={FILLED_BUTTON} autoFocus>
          Got it
        </button>
      </footer>
    </div>,
    document.body,
  );
}
