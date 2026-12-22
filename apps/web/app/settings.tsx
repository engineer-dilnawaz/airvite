"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  FEEDBACK_AREAS,
  FEEDBACK_FREQUENCIES,
  FEEDBACK_KINDS,
  FEEDBACK_TAGS,
  MAX_ATTACHMENT_BYTES,
  MAX_DEVICE_NAME_LENGTH,
  MAX_FEEDBACK_LENGTH,
  type FeedbackArea,
  type FeedbackDevice,
  type FeedbackFrequency,
  type FeedbackKind,
  type FeedbackRequest,
  type FeedbackTag,
  type PairedSettings,
} from "@landrop/protocol";
import { useInstallApp } from "./install-app";
import { CropSheet } from "./crop-sheet";
import { deviceDetails, deviceLines } from "./device-details";
import { createPortal } from "react-dom";
import { AVATARS, AVATAR_KINDS, AvatarArt, avatarPicture, defaultAvatar, findAvatars, suggestedAvatars, type AvatarId, type AvatarKind } from "./avatars";
import { guessDeviceName, suggestNames } from "./device-name";
import { Avatar, BackIcon, BellIcon, CameraIcon, ChatsIcon, ChevronIcon, CloseIcon, DoubleTickIcon, FILLED_BUTTON, formatBytes, ICON_BUTTON, ImageIcon, InfoIcon, InstallIcon, Logo, NewChatIcon, PeopleIcon, RestartIcon, SearchIcon, Segmented, StorageIcon, Sheet, Spinner, SunIcon, TEXT_BUTTON, TickIcon, Toast, UserIcon, useEscape, WifiIcon, type ToastNotice } from "./ui";
import { ReleaseNotes, type NotifyAbout, type UpdateState } from "./host-update";
import { releaseFor } from "./whats-new";
import { useDevMode } from "./dev-mode";
import { StoragePage } from "./storage";
import { PeerDiagnostics } from "./peer-diagnostics";

export type Theme = "system" | "light" | "dark";

interface NotificationSettings {
  notifications: boolean;
  previews: boolean;
  about: NotifyAbout;
}

/** The per-kind switches under "Notify me about", in the order they show. */
const NOTIFY_ABOUT: { key: keyof NotifyAbout; label: string; hint: string }[] = [
  { key: "messages", label: "Messages", hint: "Your chats and groups" },
  { key: "mentions", label: "Mentions and replies", hint: "Even when Messages is off" },
  { key: "lounge", label: "Wi-Fi Lounge", hint: "Everyone on this Wi-Fi" },
  { key: "clipboard", label: "Clipboard", hint: "Your shared clip is copied or unshared" },
  { key: "pairing", label: "Pairing and history", hint: "Requests and their answers" },
  { key: "groups", label: "Groups", hint: "You're added to one" },
];

// Both choices are classes on <html>, applied before first paint by the script in layout.tsx,
// which also follows the device while the theme is "system".
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const changed = () => listeners.forEach((listener) => listener());

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing: the choice still applies until reload.
  }
}

/**
 * The chat looks: each is a data attribute on <html> (data-accent, data-text, …) that globals.css
 * styles, saved as "landrop.<name>". The first option of each is the default and has no attribute.
 */
const LOOKS = {
  accent: ["green", "purple"],
  text: ["medium", "small", "large"],
  wall: ["doodles", "plain", "dots", "grid", "lines", "waves"],
} as const;
type Look = keyof typeof LOOKS;
type LookValue<L extends Look> = (typeof LOOKS)[L][number];

function readLook<L extends Look>(look: L): LookValue<L> {
  const value = document.documentElement.dataset[look];
  return (LOOKS[look] as readonly string[]).includes(value ?? "") ? (value as LookValue<L>) : LOOKS[look][0];
}
function setLook<L extends Look>(look: L, value: LookValue<L>) {
  if (value === LOOKS[look][0]) delete document.documentElement.dataset[look];
  else document.documentElement.dataset[look] = value;
  save(`landrop.${look}`, value);
  changed();
}
function useLook<L extends Look>(look: L): [LookValue<L>, (value: LookValue<L>) => void] {
  const value = useSyncExternalStore(subscribe, () => readLook(look), () => LOOKS[look][0]);
  return [value, (next) => setLook(look, next)];
}

let theme: Theme | undefined;
function readTheme(): Theme {
  if (!theme) {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("landrop.theme");
    } catch {
      // Storage unavailable: follow the device.
    }
    theme = saved === "light" || saved === "dark" ? saved : "system";
  }
  return theme;
}
function setTheme(next: Theme) {
  theme = next;
  save("landrop.theme", next);
  window.dispatchEvent(new Event("landrop:theme"));
  changed();
}

const THEMES = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
] as const;

const useTheme = () => useSyncExternalStore(subscribe, readTheme, (): Theme => "system");

/** WhatsApp-style settings, shown in the list column. Sections get added here as features land. */
export type SettingsPage = "profile" | "appearance" | "chats" | "notifications" | "storage" | "peers" | "feedback" | "developer" | "about";

const PAGES: { id: SettingsPage; label: string; hint: string; icon: ReactNode }[] = [
  { id: "profile", label: "Profile", hint: "Your name and avatar", icon: <PeopleIcon /> },
  { id: "appearance", label: "Appearance", hint: "Theme, colour, text size, wallpaper", icon: <SunIcon /> },
  { id: "chats", label: "Chats", hint: "Live typing, sending files, paired chats", icon: <ChatsIcon /> },
  { id: "notifications", label: "Notifications", hint: "Alerts for new messages", icon: <BellIcon /> },
  { id: "storage", label: "Storage", hint: "What AirVite keeps, and freeing up space", icon: <StorageIcon /> },
  { id: "peers", label: "Diagnostics", hint: "Other AirVites this computer knows, and how it reaches them", icon: <WifiIcon /> },
  { id: "feedback", label: "Send feedback", hint: "Report a problem or suggest an idea", icon: <NewChatIcon /> },
  { id: "developer", label: "Developer mode", hint: "For testing: the log, crashes and issues", icon: <NewChatIcon /> },
  { id: "about", label: "About AirVite", hint: "Version, what's new and updates", icon: <InfoIcon size={24} /> },
];

/** Pop-up alerts come from the host app, so only its own window has that page. */
const inHostApp = () => typeof window !== "undefined" && !!window.landrop?.notifications;
/** Developer mode lives in the laptop's own app, as a page of its own like on Android. */
const inHostDev = () => typeof window !== "undefined" && !!window.landrop?.dev;

/** The list of settings on the left: your profile, then each group of options. The details open beside it. */
export function Settings({
  selfName,
  selfId,
  page,
  onPage,
  passkey,
  isHost,
}: {
  selfName?: string;
  selfId?: string;
  /** This computer's own window: only it has the peer diagnostics. */
  isHost?: boolean;
  /** Face ID restore, on phones: whether it's set up for this device, and setting it up. */
  passkey?: { on: boolean; label: string; setUp: () => void };
  /** The page open on the right; on a phone, none until one is tapped. */
  page?: SettingsPage;
  onPage: (page: SettingsPage) => void;
}) {
  const row = (id: SettingsPage, label: string, hint: string, icon: ReactNode) => (
    <button
      key={id}
      onClick={() => onPage(id)}
      aria-current={page === id ? "page" : undefined}
      className={`flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-hover ${page === id ? "md:bg-hover" : ""}`}
    >
      <span className="flex size-10 shrink-0 items-center justify-center text-muted">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px]">{label}</span>
        <span className="block truncate text-[13px] text-muted">{hint}</span>
      </span>
    </button>
  );
  const app = useInstallApp();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-16 shrink-0 items-center px-5 pt-[env(safe-area-inset-top)] box-content md:box-border md:pt-0">
        <h1 className="text-[22px] font-bold">Settings</h1>
      </header>
      <div className="flex-1 overflow-y-auto">
        <button
          onClick={() => onPage("profile")}
          className={`flex w-full items-center gap-4 px-5 py-4 text-left hover:bg-hover ${page === "profile" ? "md:bg-hover" : ""}`}
        >
          <Avatar name={selfName ?? "?"} seed={selfId} size="xl" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[19px]">{selfName ?? "Joining…"}</span>
            <span className="block text-[14px] text-muted">Your profile</span>
          </span>
        </button>
        <div className="pt-1">
          {PAGES.filter((p) => p.id !== "profile" && (p.id !== "notifications" || inHostApp()) && (p.id !== "peers" || isHost) && (p.id !== "developer" || inHostDev())).map((p) => row(p.id, p.label, p.hint, p.icon))}
          {app.kind !== "none" && (
            <button onClick={app.install} className="flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-hover">
              <span className="flex size-10 shrink-0 items-center justify-center text-muted">
                <InstallIcon />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[16px]">Install app</span>
                <span className="block truncate text-[13px] text-muted">{app.kind === "android-app" ? "Get the AirVite Android app" : "Add AirVite to your home screen"}</span>
              </span>
            </button>
          )}
          {passkey && (
            <button onClick={passkey.setUp} className="flex w-full items-center gap-4 px-5 py-3 text-left hover:bg-hover">
              <span className="flex size-10 shrink-0 items-center justify-center text-muted">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 15.5a3.5 3.5 0 0 0 5 0" />
                </svg>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[16px]">Restore with {passkey.label}</span>
                <span className="block truncate text-[13px] text-muted">
                  {passkey.on ? "On: a new phone can get this device back" : "Set up, so a new phone can get this device back"}
                </span>
              </span>
            </button>
          )}
          {app.sheet}
        </div>
      </div>
    </div>
  );
}

/** The page chosen in the settings list, shown on the right (a full screen on phones, with a way back). */
export function SettingsDetail({
  page,
  selfName,
  selfId,
  onRename,
  onPhoto,
  onFeedback,
  onHostVersion,
  paired,
  storage,
  peers,
  onBack,
}: {
  page: SettingsPage;
  /** This computer's own window only: what the peer diagnostics need. */
  peers?: Parameters<typeof PeerDiagnostics>[0];
  /** What the Storage page needs: whether this is the host, and how to reach it. */
  storage: Parameters<typeof StoragePage>[0];
  /** This laptop's own window only: how paired chats' history shows, and how Pair confirms. */
  paired?: { settings: PairedSettings; onChange: (change: Partial<PairedSettings>) => void };
  selfName?: string;
  selfId?: string;
  /** Saves a new name. */
  onRename: (name: string) => void;
  /** A new profile photo, or undefined to remove it. */
  onPhoto: (photo: Blob | undefined) => void;
  /** Sends feedback to the developer through the host; rejects with a message to show. */
  onFeedback: (feedback: FeedbackRequest) => Promise<void>;
  /** The LANDrop version the host computer runs, for devices that aren't the host app. */
  onHostVersion: () => Promise<string | undefined>;
  /** Phones only: back to the list. */
  onBack: () => void;
}) {
  const title = PAGES.find((p) => p.id === page)!.label;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel md:bg-bar">
      <header className="flex h-16 shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)] box-content md:box-border md:px-8 md:pt-0">
        <button onClick={onBack} className={`${ICON_BUTTON} text-foreground md:hidden`} aria-label="Back to settings">
          <BackIcon />
        </button>
        <h2 className="pl-2 text-[22px] font-bold md:pl-0">{title}</h2>
      </header>
      <div className="flex-1 overflow-y-auto">
        <div key={page} className="page-in mx-auto w-full max-w-xl">
          {page === "profile" && <ProfilePage selfName={selfName} selfId={selfId} onRename={onRename} onPhoto={onPhoto} />}
          {page === "appearance" && <AppearancePage />}
          {page === "chats" && <ChatsPage paired={paired} />}
          {page === "notifications" && <HostNotifications />}
          {page === "storage" && <StoragePage {...storage} />}
          {page === "peers" && peers && <PeerDiagnostics {...peers} />}
          {page === "feedback" && <FeedbackPage onSend={onFeedback} />}
          {page === "developer" && <DevModeSetting />}
          {page === "about" && <AboutPage onHostVersion={onHostVersion} />}
        </div>
      </div>
    </div>
  );
}

const FEEDBACK_LABELS: Record<FeedbackKind, string> = { problem: "Problem", idea: "Idea", other: "Something else" };
const AREA_LABELS: Record<FeedbackArea, string> = {
  joining: "Joining or the QR code",
  sending: "Sending files",
  chat: "Chat and messages",
  folders: "Folders",
  install: "Installing or updating",
  other: "Something else",
};
const FREQUENCY_LABELS: Record<FeedbackFrequency, string> = { always: "Every time", sometimes: "Sometimes", once: "Just once" };
const TAG_LABELS: Record<FeedbackTag, string> = {
  "wont-connect": "Won't connect",
  slow: "Too slow",
  froze: "Froze or crashed",
  failed: "File didn't arrive",
  confusing: "Confusing",
  "looks-wrong": "Looks wrong",
};

/** Report a problem, suggest an idea or say anything else, mostly by choosing. It goes to the developer through the host computer. */
function FeedbackPage({ onSend }: { onSend: (feedback: FeedbackRequest) => Promise<void> }) {
  const [kind, setKind] = useState<FeedbackKind>("problem");
  const [area, setArea] = useState<FeedbackArea | "">("");
  const [frequency, setFrequency] = useState<FeedbackFrequency>();
  const [tags, setTags] = useState<FeedbackTag[]>([]);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string>();
  // Read after the page loads: a browser's details are not known while the page is built, and the LANDrop app adds its own system.
  const [details, setDetails] = useState<FeedbackDevice>();
  useEffect(() => {
    let live = true;
    const info = window.landrop?.app?.info();
    void (info ?? Promise.resolve(undefined)).then((host) => live && setDetails(deviceDetails(host?.system)));
    return () => {
      live = false;
    };
  }, []);
  const problem = kind === "problem";
  const ready = (message.trim().length >= 3 || (problem && tags.length > 0)) && state !== "sending";
  const toggleTag = (tag: FeedbackTag) => setTags((current) => (current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag]));

  async function send() {
    setState("sending");
    setError(undefined);
    try {
      await onSend({
        kind,
        area: area || undefined,
        ...(problem && { frequency, tags }),
        message: message.trim() || undefined,
        device: details,
        email: email.trim() || undefined,
      });
      setMessage("");
      setTags([]);
      setFrequency(undefined);
      setState("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send that");
      setState("idle");
    }
  }

  if (state === "sent") {
    return (
      <section className="px-5 py-10 text-center">
        <p className="text-[18px] font-medium">Thank you</p>
        <p className="mt-1 text-[14px] text-muted">It reached the developer, who reads every one.</p>
        <button onClick={() => setState("idle")} className={`${FILLED_BUTTON} mt-6`}>
          Send another
        </button>
      </section>
    );
  }

  const chip = (on: boolean) => `flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[14px] transition-colors ${on ? "bg-accent-fill text-white" : "bg-field hover:bg-hover"}`;
  const label = "mt-5 mb-2 text-[13px] font-medium text-muted";
  return (
    <section className="px-5 py-5">
      <p className="text-[13px] text-muted">
        Pick what fits, and add a few words only if you want to. Only your choices, your words and the device details below are sent. Never your chats or files.
      </p>
      <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-label="What is this about">
        {FEEDBACK_KINDS.map((k) => (
          <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={chip(kind === k)}>
            {FEEDBACK_LABELS[k]}
          </button>
        ))}
      </div>

      <p className={label}>Which part?</p>
      <div className="relative">
        <select
          value={area}
          onChange={(e) => setArea(e.target.value as FeedbackArea | "")}
          aria-label="Which part of AirVite"
          className={`h-12 w-full appearance-none rounded-2xl bg-field pl-4 pr-11 text-[16px] outline-none transition-colors focus:bg-hover ${area ? "" : "text-muted"}`}
        >
          <option value="">Choose one</option>
          {FEEDBACK_AREAS.map((a) => (
            <option key={a} value={a}>
              {AREA_LABELS[a]}
            </option>
          ))}
        </select>
        <span aria-hidden className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted">
          <ChevronIcon />
        </span>
      </div>

      {problem && (
        <>
          <p className={label}>What happened?</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="What happened">
            {FEEDBACK_TAGS.map((t) => (
              <button key={t} role="checkbox" aria-checked={tags.includes(t)} onClick={() => toggleTag(t)} className={chip(tags.includes(t))}>
                {tags.includes(t) && <TickIcon />}
                {TAG_LABELS[t]}
              </button>
            ))}
          </div>
          <p className={label}>How often?</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How often">
            {FEEDBACK_FREQUENCIES.map((f) => (
              <button key={f} role="radio" aria-checked={frequency === f} onClick={() => setFrequency(f)} className={chip(frequency === f)}>
                {FREQUENCY_LABELS[f]}
              </button>
            ))}
          </div>
        </>
      )}

      <p className={label}>{problem ? "Anything else? (optional)" : "Tell us a little"}</p>
      <textarea
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        maxLength={MAX_FEEDBACK_LENGTH}
        rows={4}
        aria-label="Your message"
        placeholder={problem ? "What were you trying to do?" : kind === "idea" ? "What would make AirVite better for you?" : "Anything you like"}
        className="w-full resize-none rounded-2xl bg-field p-4 text-[16px] outline-none transition-colors placeholder:text-muted focus:bg-hover"
      />
      <input
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        maxLength={120}
        aria-label="Email, optional"
        placeholder="Email (optional, only if you want a reply)"
        className="mt-3 h-12 w-full rounded-2xl bg-field px-4 text-[16px] outline-none transition-colors placeholder:text-muted focus:bg-hover"
      />
      {details && (
        <details className="group mt-4 rounded-2xl bg-field px-4 py-3" aria-label="Device details sent with your feedback">
          <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium">Your device details will be sent too</span>
              <span className="block truncate text-[12px] text-muted">{[details.device, details.os, details.browser].filter(Boolean).join(" · ")}</span>
            </span>
            <span aria-hidden className="shrink-0 text-muted transition-transform duration-200 group-open:rotate-180">
              <ChevronIcon />
            </span>
          </summary>
          <p className="mt-3 text-[12px] text-muted">So the problem can be reproduced. No name, no network and no address.</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-[13px]">
            {deviceLines(details).map((line) => (
              <div key={line.label} className="contents">
                <dt className="text-muted">{line.label}</dt>
                <dd className="break-words">{line.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {error && (
        <p role="alert" className="mt-3 text-[14px] text-red-600">
          {error}
        </p>
      )}
      <button onClick={() => void send()} disabled={!ready} className={`${FILLED_BUTTON} mt-4`}>
        {state === "sending" ? "Sending…" : "Send"}
      </button>
    </section>
  );
}

function AppearancePage() {
  const theme = useTheme();
  const [accent, setAccent] = useLook("accent");
  const [text, setText] = useLook("text");
  const [wall, setWall] = useLook("wall");
  return (
    <section aria-labelledby="theme-title" className="px-5 pb-5 pt-2">
      {/* The real bubble and wallpaper styles, so the preview is exactly what chats will look like. Kept in sight, as on Android. */}
      <div aria-hidden className="wallpaper sticky top-0 z-10 mt-3 flex flex-col gap-1 overflow-hidden rounded-xl px-4 py-4">
        <div className="relative ml-2 w-fit max-w-[80%] rounded-(--bubble-radius) bg-bubble-in px-3 pt-2 pb-2 text-(length:--chat-text) leading-(--chat-leading)">
          Did the photos come through? 📸
          <span className="float-right mt-2 -mb-1.5 ml-2.5 text-[11px] leading-4 opacity-60">9:41</span>
        </div>
        <div className="relative mt-2 mr-2 w-fit max-w-[80%] self-end rounded-(--bubble-radius) bg-bubble-out px-3 pt-2 pb-2 text-(length:--chat-text) leading-(--chat-leading) text-bubble-out-ink">
          All of them, thanks!
          <span className="float-right mt-2 -mb-1.5 ml-2.5 inline-flex items-center gap-1 text-[11px] leading-4">
            <span className="opacity-60">9:42</span>
            <span className="text-[#53bdeb]">
              <DoubleTickIcon />
            </span>
          </span>
        </div>
        <div className="relative mr-2 w-fit max-w-[80%] self-end rounded-(--bubble-radius) bg-bubble-out px-3 pt-2 pb-2 text-(length:--chat-text) leading-(--chat-leading) text-bubble-out-ink">
          See you at 5
          <span className="float-right mt-2 -mb-1.5 ml-2.5 inline-flex items-center gap-1 text-[11px] leading-4 opacity-60">
            9:42
            <TickIcon />
          </span>
        </div>
      </div>

      <h3 id="theme-title" className="mt-6 text-[15px] font-medium">
        Theme
      </h3>
      <p className="mt-1 text-[13px] text-muted">System follows this device’s light or dark setting.</p>
      <div className="mt-4 grid grid-cols-3 gap-3" role="radiogroup" aria-labelledby="theme-title">
        {THEMES.map(([id, label]) => (
          <button
            key={id}
            role="radio"
            aria-checked={theme === id}
            onClick={() => setTheme(id)}
            className={`group relative flex flex-col items-stretch gap-2 rounded-xl p-2 text-left transition-all duration-300 ease-out hover:-translate-y-0.5 active:scale-[0.97] motion-reduce:transition-none ${
              theme === id ? "bg-chip-on" : "bg-field"
            }`}
          >
            <ThemePreview mode={id} />
            <span className="flex items-center justify-between px-1 text-[14px] font-medium">
              {label}
              <span
                aria-hidden
                className={`flex size-5 items-center justify-center rounded-full transition-colors duration-300 ${
                  theme === id ? "bg-accent-fill text-white" : "bg-muted/35"
                }`}
              >
                {theme === id && (
                  <span className="pop-in">
                    <TickIcon />
                  </span>
                )}
              </span>
            </span>
          </button>
        ))}
      </div>

      <h3 id="text-title" className="mt-6 text-[15px] font-medium">
        Text size
      </h3>
      <p className="mt-1 text-[13px] text-muted">For messages in every chat.</p>
      <Segmented
        label="text-title"
        options={[
          ["small", "Small"],
          ["medium", "Medium"],
          ["large", "Large"],
        ]}
        value={text}
        onChange={setText}
      />

      <h3 id="colour-title" className="mt-6 text-[15px] font-medium">
        Colour
      </h3>
      <p className="mt-1 text-[13px] text-muted">Buttons, your bubbles and highlights.</p>
      <div className="mt-3 flex gap-3" role="radiogroup" aria-labelledby="colour-title">
        {LOOKS.accent.map((id) => (
          <button
            key={id}
            role="radio"
            aria-checked={accent === id}
            aria-label={id[0].toUpperCase() + id.slice(1)}
            title={id[0].toUpperCase() + id.slice(1)}
            onClick={() => setAccent(id)}
            className={`flex size-10 items-center justify-center rounded-full transition ${
              accent === id ? "" : "hover:scale-105"
            }`}
            style={{ background: SWATCHES[id] }}
          >
            {accent === id && (
              <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
            )}
          </button>
        ))}
      </div>

      <h3 id="wall-title" className="mt-6 text-[15px] font-medium">
        Chat wallpaper
      </h3>
      <p className="mt-1 text-[13px] text-muted">Behind the messages in every chat.</p>
      <div className="mt-3 grid grid-cols-3 gap-2" role="radiogroup" aria-labelledby="wall-title">
        {WALLPAPERS.map(([id, label]) => (
          // Each tile shows that wallpaper by setting it just on the tile.
          <button
            key={id}
            role="radio"
            aria-checked={wall === id}
            onClick={() => setWall(id)}
            className={`flex flex-col items-center gap-1.5 rounded-xl p-1.5 text-[13px] ${wall === id ? "bg-field font-medium" : "text-muted hover:bg-hover"}`}
          >
            <span className="block h-14 w-full overflow-hidden rounded-lg">
              <span className={`wallpaper wall-tile wall-${id} block size-full`} />
            </span>
            {label}
          </button>
        ))}
      </div>
      <p className="mt-3 text-[13px] text-muted">Only changes how AirVite looks on this device.</p>
    </section>
  );
}

/** A miniature chat in the theme's own colours; "system" shows both halves. */
function ThemePreview({ mode }: { mode: Theme }) {
  const scene = (dark: boolean) => (
    <div className={`absolute inset-0 flex flex-col gap-1.5 p-2 ${dark ? "bg-[#0e1418]" : "bg-[#efeae2]"}`}>
      <span className={`h-1.5 w-8 rounded-full ${dark ? "bg-[#26313a]" : "bg-[#e3dccf]"}`} />
      <span className={`h-3 w-14 rounded-md ${dark ? "bg-[#202b31]" : "bg-white"}`} />
      <span className={`ml-auto h-3 w-10 rounded-md ${dark ? "bg-[#0a5c48]" : "bg-[#0a7153]"}`} />
      <span className={`h-3 w-12 rounded-md ${dark ? "bg-[#202b31]" : "bg-white"}`} />
    </div>
  );
  return (
    <div aria-hidden className="relative h-20 overflow-hidden rounded-lg">
      {scene(mode === "dark")}
      {mode === "system" && <div className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">{scene(true)}</div>}
    </div>
  );
}

const AVATAR_KEY = "landrop.avatar";
/** How many avatars are suggested in the quick row; the whole collection is a tap away. */
const QUICK_AVATARS = 6;

function readAvatar(): AvatarId | undefined {
  try {
    const saved = localStorage.getItem(AVATAR_KEY);
    return AVATARS.find((a) => a.id === saved)?.id;
  } catch {
    return undefined;
  }
}

function rememberAvatar(id: AvatarId | undefined) {
  try {
    if (id) localStorage.setItem(AVATAR_KEY, id);
    else localStorage.removeItem(AVATAR_KEY);
  } catch {
    // Private browsing: the avatar still applies until reload.
  }
}

/** Your picture and name: pick an avatar or your own photo on top, change your name below. */
function ProfilePage({
  selfName,
  selfId,
  onRename,
  onPhoto,
}: {
  selfName?: string;
  selfId?: string;
  onRename: (name: string) => void;
  onPhoto: (photo: Blob | undefined) => void;
}) {
  const [chosen, setChosen] = useState<AvatarId | undefined>(readAvatar);
  /** A photo picked here, shown at once while it uploads. */
  const [photo, setPhoto] = useState<string>();
  const [error, setError] = useState<string>();
  const [browsing, setBrowsing] = useState(false);
  const [cropping, setCropping] = useState<File>();
  // Dealt once, so picking one doesn't shuffle the row under your finger.
  const [suggested] = useState(() => suggestedAvatars(QUICK_AVATARS, selfName, selfId));
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => () => (photo ? URL.revokeObjectURL(photo) : undefined), [photo]);

  async function chooseAvatar(id: AvatarId) {
    setBrowsing(false);
    setPhoto(undefined);
    setChosen(id);
    setError(undefined);
    rememberAvatar(id);
    try {
      onPhoto(await avatarPicture(id));
    } catch {
      setError("That avatar couldn’t be set. Try again.");
    }
  }

  function usePhoto(square: Blob) {
    setCropping(undefined);
    setPhoto(URL.createObjectURL(square));
    setChosen(undefined);
    rememberAvatar(undefined);
    onPhoto(square);
  }

  // One chosen from the whole collection takes the row's last place, so it's always visible.
  const quick = suggested.map((id) => AVATARS.find((a) => a.id === id)!);
  const picked = AVATARS.find((a) => a.id === chosen);
  if (picked && !quick.includes(picked)) quick[QUICK_AVATARS - 1] = picked;
  // The animal in playful name ideas: the avatar you have, or the one you'd be shown without picking.
  const animal = picked ?? (selfId ? AVATARS.find((a) => a.id === defaultAvatar(selfId)) : undefined);

  return (
    <div className="flex flex-col gap-8 px-5 py-6">
      <section aria-label="Your picture" className="flex flex-col items-center">
        <div className="relative">
          <div key={photo ?? chosen ?? "current"} className="pop-in flex size-28 items-center justify-center overflow-hidden rounded-full">
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element -- a local preview of the picked photo
              <img src={photo} alt="" className="size-full object-cover" />
            ) : picked ? (
              <AvatarArt id={picked.id} className="size-full" />
            ) : (
              <Avatar name={selfName ?? "?"} seed={selfId} size="profile" />
            )}
          </div>
          <button
            onClick={() => file.current?.click()}
            aria-label="Choose your own photo"
            title="Choose your own photo"
            className="absolute -bottom-1 -right-1 flex size-10 items-center justify-center rounded-full bg-accent-fill text-white transition-transform hover:scale-110 active:scale-95"
          >
            <CameraIcon size={20} />
          </button>
        </div>
        <p className="mt-4 max-w-xs text-center text-[14px] text-muted">Everyone on this Wi-Fi sees this next to your name.</p>
      </section>

      <section aria-labelledby="avatar-title">
        <div className="flex items-baseline justify-between">
          <h3 id="avatar-title" className="text-[15px] font-medium">
            Suggested avatars
          </h3>
          <button onClick={() => setBrowsing(true)} className="rounded-lg px-2 py-1 text-[13px] font-medium text-chip-on-ink transition-colors hover:bg-hover">
            See all {AVATARS.length}
          </button>
        </div>
        <div className="mt-3 flex items-center gap-1.5" role="radiogroup" aria-labelledby="avatar-title">
          {quick.map((a) => (
            <button
              key={a.id}
              role="radio"
              aria-checked={chosen === a.id}
              aria-label={a.label}
              title={a.label}
              onClick={() => void chooseAvatar(a.id)}
              className={`aspect-square max-w-14 flex-1 rounded-2xl p-1 transition-all duration-300 hover:scale-105 active:scale-95 motion-reduce:transition-none ${chosen === a.id ? "bg-chip-on" : "hover:bg-hover"}`}
            >
              <AvatarArt id={a.id} className="size-full rounded-full" />
            </button>
          ))}
        </div>

        <button
          onClick={() => file.current?.click()}
          className="mt-4 flex w-full items-center gap-3.5 rounded-2xl bg-field px-4 py-3 text-left transition-all hover:bg-hover active:scale-[0.99]"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-panel">
            <ImageIcon size={20} />
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] font-medium">Use your own photo</span>
            <span className="block text-[13px] text-muted">JPEG or PNG. It’s cropped to a square.</span>
          </span>
        </button>
        <input
          ref={file}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = "";
            if (picked) setCropping(picked);
          }}
        />
        {error && <p className="mt-3 text-[13px] text-danger">{error}</p>}
      </section>

      <NameForm selfName={selfName} animal={animal?.label ?? "Fox"} onRename={onRename} />

      {cropping && <CropSheet file={cropping} onDone={usePhoto} onClose={() => setCropping(undefined)} />}
      {browsing && <AvatarBrowser chosen={chosen} onPick={(id) => void chooseAvatar(id)} onClose={() => setBrowsing(false)} />}
    </div>
  );
}

/** The whole collection, full screen: search it from the header, or narrow it to a kind. */
function AvatarBrowser({ chosen, onPick, onClose }: { chosen?: AvatarId; onPick: (id: AvatarId) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<AvatarKind>();
  useEscape(onClose);
  const shown = findAvatars(query, kind);
  const filters = [{ id: undefined, label: "All" }, ...AVATAR_KINDS];
  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby="avatars-title" className="fixed inset-0 z-50 flex flex-col bg-panel text-foreground">
      <h2 id="avatars-title" className="sr-only">
        All avatars
      </h2>
      <header className="flex items-center gap-1 bg-bar px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-6 md:pb-3 md:pt-3">
        <button onClick={onClose} className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-hover" aria-label="Back to your profile" title="Back">
          <BackIcon />
        </button>
        <label className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-field px-3 text-muted transition-colors focus-within:bg-hover">
          <SearchIcon size={18} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${AVATARS.length} avatars`}
            aria-label="Search avatars"
            // A keyboard popping up would hide the collection on a phone; on a computer, type straight away.
            autoFocus={typeof matchMedia !== "undefined" && matchMedia("(pointer: fine)").matches}
            className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              aria-label="Clear search"
              title="Clear"
              className="flex size-6 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-panel hover:text-foreground"
            >
              <CloseIcon size={14} />
            </button>
          )}
        </label>
      </header>
      <div className="flex shrink-0 gap-1.5 overflow-x-auto bg-bar px-3 pb-3 [scrollbar-width:none] md:px-6" role="group" aria-label="Show">
        {filters.map((f) => {
          const count = findAvatars(query, f.id).length;
          return (
            <button
              key={f.label}
              onClick={() => setKind(f.id)}
              aria-pressed={kind === f.id}
              className={`flex h-8 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-[13px] font-medium transition-colors active:scale-95 ${
                kind === f.id ? "bg-foreground text-panel" : "bg-field text-muted hover:bg-hover hover:text-foreground"
              }`}
            >
              {f.label}
              <span className="tabular-nums opacity-70">{count}</span>
            </button>
          );
        })}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        {shown.length === 0 ? (
          <p className="px-6 py-16 text-center text-[15px] text-muted">No avatars match “{query.trim()}”.</p>
        ) : (
          <div className="mx-auto grid max-w-3xl grid-cols-4 gap-1 p-3 sm:grid-cols-6" role="radiogroup" aria-labelledby="avatars-title">
            {shown.map((a) => (
              <button
                key={a.id}
                role="radio"
                aria-checked={chosen === a.id}
                onClick={() => onPick(a.id)}
                className={`flex flex-col items-center gap-1.5 rounded-2xl p-2 transition-all duration-200 hover:scale-105 active:scale-95 ${chosen === a.id ? "bg-chip-on" : "hover:bg-hover"}`}
              >
                <AvatarArt id={a.id} className="size-14 rounded-full" />
                <span className="text-[12px] text-muted">{a.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Your display name: what the other devices see next to your messages. */
function NameForm({ selfName, animal, onRename }: { selfName?: string; animal: string; onRename: (name: string) => void }) {
  // What's typed; until something is, the saved name shows.
  const [typed, setTyped] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [round, setRound] = useState(0);
  const value = typed ?? selfName ?? "";
  const trimmed = value.trim();
  const changed = !!trimmed && trimmed !== selfName;
  const device = guessDeviceName(navigator.userAgent, navigator.maxTouchPoints).split(" · ")[0];
  const ideas = suggestNames(selfName ?? "", device, animal, round).filter((n) => n !== trimmed && n.length <= MAX_DEVICE_NAME_LENGTH);
  return (
    <form
      aria-labelledby="name-title"
      className="rounded-3xl bg-field p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed) return;
        onRename(trimmed);
        setTyped(undefined);
        setSaved(true);
        setTimeout(() => setSaved(false), 2200);
      }}
    >
      <h3 id="name-title" className="text-[15px] font-medium">
        Display name
      </h3>
      <p className="mt-0.5 text-[13px] text-muted">Shown next to your messages and in the device list.</p>
      <div className="relative mt-4">
        <span aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted">
          <UserIcon size={20} />
        </span>
        <input
          value={value}
          onChange={(e) => {
            setTyped(e.target.value);
            setSaved(false);
          }}
          maxLength={MAX_DEVICE_NAME_LENGTH}
          aria-labelledby="name-title"
          placeholder="Your name"
          className="h-12 w-full rounded-2xl bg-panel pl-11 pr-14 text-[16px] outline-none transition-colors placeholder:text-muted focus:bg-chip-on"
        />
        <span aria-hidden className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[12px] tabular-nums text-muted">
          {trimmed.length}/{MAX_DEVICE_NAME_LENGTH}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Name ideas">
        {ideas.map((idea) => (
          <button
            key={idea}
            type="button"
            onClick={() => {
              setTyped(idea);
              setSaved(false);
            }}
            className="h-8 rounded-xl bg-panel px-2.5 text-[13px] font-medium transition-colors hover:bg-hover active:scale-95"
          >
            {idea}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setRound((r) => r + 1)}
          aria-label="More name ideas"
          title="More ideas"
          className="flex size-8 items-center justify-center rounded-xl text-muted transition-colors hover:bg-hover hover:text-foreground active:scale-95"
        >
          <RestartIcon size={16} />
        </button>
      </div>
      <div className="mt-4 flex items-center justify-end gap-3">
        {saved && (
          <span role="status" className="pop-in flex items-center gap-1.5 text-[13px] font-medium text-chip-on-ink">
            <TickIcon /> Saved
          </span>
        )}
        <button type="submit" disabled={!changed} className={FILLED_BUTTON}>
          Save name
        </button>
      </div>
    </form>
  );
}

export function SwitchRow({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={`relative mt-3 flex items-center justify-between gap-4 py-1 text-[15px] ${disabled ? "opacity-50" : "cursor-pointer"}`}>
      <span>
        {label}
        {hint && <span className="block text-[13px] text-muted">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden
        className="relative h-6 w-10 shrink-0 rounded-full bg-field transition-colors peer-checked:bg-accent after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
      />
    </label>
  );
}

/** The app's icon in the picked colour, as the phones show it: its A and V on the icon's gradient. */
function AppIconTile({ size }: { size: number }) {
  const [accent] = useLook("accent");
  const shades = accent === "purple" ? ["#8b9cff", "#7c3aed", "#5b21b6"] : ["#5eeab0", "#10b981", "#047857"];
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center overflow-hidden"
      style={{ width: size, height: size, borderRadius: size * 0.28, background: `linear-gradient(135deg, ${shades.join(", ")})` }}
    >
      <svg viewBox="0 0 108 108" width={size * 1.15} height={size * 1.15}>
        <g transform="translate(54 55) scale(0.7) translate(-54 -55)" fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22,78 L39,32 L56,78" strokeWidth={9} />
          <path d="M52,32 L69,78 L86,32" strokeWidth={9} />
          <path d="M30,63 Q39,55 48,63" strokeWidth={6} />
        </g>
      </svg>
    </span>
  );
}

/** The system's own notification settings: macOS's Notifications pane, or Windows' (both allowed by the host app). */
const SYSTEM_NOTIFICATIONS = () =>
  /Windows/.test(navigator.userAgent) ? "ms-settings:notifications" : "x-apple.systempreferences:com.apple.Notifications-Settings.extension";

/**
 * Notifications, as on the phones: the system's own settings as a strip on top, a banner as it would arrive now (under
 * the app icon in the picked colour), the two main switches, then each kind. They come from the host app, so only its
 * own window offers them.
 */
function HostNotifications() {
  const bridge = typeof window === "undefined" ? undefined : window.landrop?.notifications;
  const [state, setState] = useState<NotificationSettings>();
  useEffect(() => {
    void bridge?.get().then(setState);
  }, [bridge]);
  if (!bridge || !state) return null;
  const change = (next: Partial<Omit<NotificationSettings, "about">> & { about?: Partial<NotifyAbout> }) => void bridge.set(next).then(setState);
  const card = "mt-2 rounded-[22px] bg-bar px-4 pb-3 pt-1";
  const label = "mb-1 ml-2 mt-6 text-[12px] font-semibold uppercase tracking-wide text-muted";
  return (
    <section aria-labelledby="notify-title" className="px-4 py-4">
      <h3 id="notify-title" className="sr-only">
        Notifications
      </h3>
      <button
        onClick={() => window.open(SYSTEM_NOTIFICATIONS())}
        className="flex w-full items-center gap-3 rounded-[18px] bg-chip-on px-3.5 py-3 text-left text-[14px] font-medium text-chip-on-ink transition-opacity active:opacity-70"
      >
        <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
          <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
          <circle cx={15} cy={7} r={2} />
          <circle cx={9} cy={17} r={2} />
        </svg>
        <span className="flex-1">Sound, alerts and lock screen</span>
        <span className="font-semibold">Open ›</span>
      </button>

      {/* Off, the same banner fades behind a pill that says so, so what turning them on brings back stays in view. */}
      <div className="relative mt-4 flex items-center justify-center rounded-[28px] bg-wall p-4">
        <div className={`flex w-full items-center gap-3 rounded-[22px] bg-panel p-3.5 transition-opacity ${state.notifications ? "" : "opacity-30"}`}>
          <AppIconTile size={40} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="flex-1 truncate text-[15px] font-semibold">Office iMac</span>
              <span className="shrink-0 text-[12px] text-muted">AirVite · now</span>
            </span>
            <span className="block truncate text-[14px] text-muted">{state.previews ? "Sent you the slides for tomorrow" : "New message"}</span>
          </span>
        </div>
        {!state.notifications && (
          <span className="absolute flex items-center gap-1.5 rounded-full bg-foreground px-3.5 py-2 text-[13px] font-semibold text-panel">
            <BellIcon size={16} />
            Notifications are off
          </span>
        )}
      </div>

      <h4 className={label}>Banners</h4>
      <div className={card}>
        <SwitchRow label="Notifications" hint="Banner and sound for new messages" checked={state.notifications} onChange={(on) => change({ notifications: on })} />
        <SwitchRow
          label="Show message text"
          hint={state.previews ? "Banners show what was written" : "Banners say only who wrote"}
          checked={state.previews && state.notifications}
          disabled={!state.notifications}
          onChange={(on) => change({ previews: on })}
        />
      </div>

      {/* Banners only: the Notifications tab keeps everything whatever these say. */}
      <h4 className={label}>Notify me about</h4>
      <div className={card}>
        {NOTIFY_ABOUT.map(({ key, label, hint }) => (
          <SwitchRow
            key={key}
            label={label}
            hint={hint}
            checked={state.about[key] && state.notifications}
            disabled={!state.notifications}
            onChange={(on) => change({ about: { [key]: on } })}
          />
        ))}
      </div>
    </section>
  );
}

/** Each app colour's swatch: the app icon's green and purple. */
const SWATCHES: Record<LookValue<"accent">, string> = {
  green: "#10b981",
  purple: "#7c3aed",
};

const WALLPAPERS: [LookValue<"wall">, string][] = [
  ["plain", "Plain"],
  ["doodles", "Doodles"],
  ["dots", "Dots"],
  ["grid", "Grid"],
  ["lines", "Lines"],
  ["waves", "Waves"],
];

/** WhatsApp's chat settings: how bubbles and the chat background look, with a preview. */
const UPLOAD_KEY = "landrop.uploadUnderCap";
const SEND_WAY_KEY = "landrop.sendWay";
const SHOW_SEND_WAY_KEY = "landrop.showSendWay";

/**
 * Settings → Chats → Send files as, as on the phones: Copy (the default) or Stream. What the Copy/Stream switch over
 * picked files starts on, and how every file goes when the switch is hidden. Kept per device. Before this setting,
 * the key held the last Copy or Stream picked for a paired phone, and Upload files turned off meant everything streamed.
 */
export function sendStream(): boolean {
  try {
    const way = localStorage.getItem(SEND_WAY_KEY);
    if (way === "stream" || way === "copy") return way === "stream";
    return localStorage.getItem(UPLOAD_KEY) === "off";
  } catch {
    return false;
  }
}

/** Settings → Chats → Show the Copy/Stream switch: on (the default), picked files have it; off, they go as Send files as. */
export function showSendWay(): boolean {
  try {
    return localStorage.getItem(SHOW_SEND_WAY_KEY) !== "off";
  } catch {
    return true;
  }
}

function SendWaySetting() {
  const [stream, setStream] = useState(sendStream);
  const [show, setShow] = useState(showSendWay);
  return (
    <>
      <RadioSetting
        id="send-way"
        title="Send files as"
        options={[
          ["copy", "Copy", "Theirs to keep: each one gets a copy."],
          ["stream", "Stream", "Plays from this device, which keeps it, while it’s here."],
        ]}
        value={stream ? "stream" : "copy"}
        onChange={(v) => {
          save(SEND_WAY_KEY, v);
          setStream(v === "stream");
        }}
        info={
          <>
            <p>
              <strong className="font-medium text-foreground">Copy:</strong> each one gets their own copy, which stays after this device leaves.
            </p>
            <p>
              <strong className="font-medium text-foreground">Stream:</strong> the file stays here and plays from this device: it opens at once, and leaves the
              chat when this device goes offline.
            </p>
            <p>Files over {formatBytes(MAX_ATTACHMENT_BYTES)} can only stream. Some chats can only take copies, like the Wi-Fi Lounge.</p>
          </>
        }
      />
      <SwitchRow
        label="Show the Copy/Stream switch"
        hint={show ? "Above the message box, to change it for what you’re sending." : "Every file goes as Send files as."}
        checked={show}
        onChange={(next) => {
          save(SHOW_SEND_WAY_KEY, next ? "on" : "off");
          setShow(next);
        }}
      />
    </>
  );
}

const LIVE_TYPING_KEY = "landrop.liveTyping";
/** Fired on window when Live typing is switched, so the open connection tells the host. */
export const LIVE_TYPING_EVENT = "landrop:live-typing";

/**
 * On (the default), you and others who have it on see each other's drafts as they're written. Off, what you
 * write is never sent before you send it, and you don't see anyone else's draft either. Kept per device.
 */
export function liveTyping(): boolean {
  try {
    return localStorage.getItem(LIVE_TYPING_KEY) !== "off";
  } catch {
    return true;
  }
}

function LiveTypingSetting() {
  const [on, setOn] = useState(liveTyping);
  return (
    <SwitchRow
      label="Live typing"
      hint={
        on
          ? "You see what others write as they type it, if they turned this on too, and they see yours."
          : "Others only see that you're typing. Turn on to see each other's messages as they're written, with others who turned it on."
      }
      checked={on}
      onChange={(next) => {
        save(LIVE_TYPING_KEY, next ? "on" : "off");
        setOn(next);
        window.dispatchEvent(new Event(LIVE_TYPING_EVENT));
      }}
    />
  );
}

/** Auto-clean: how long this laptop keeps the Wi-Fi Lounge's messages and files. */
function LoungeCleanSetting({ value, onChange }: { value: PairedSettings["loungeClean"]; onChange: (value: PairedSettings["loungeClean"]) => void }) {
  return (
    <RadioSetting
      id="lounge-clean"
      title="Clean up the Wi-Fi Lounge"
      options={[
        ["0", "Never", "Keep everything said and shared in the Lounge."],
        ["1", "After 1 day", "Messages and files go a day after they were sent."],
        ["7", "After 7 days", "Messages and files go a week after they were sent."],
        ["30", "After 30 days", "Messages and files go a month after they were sent."],
      ]}
      value={String(value) as "0" | "1" | "7" | "30"}
      onChange={(v) => onChange(Number(v) as PairedSettings["loungeClean"])}
      info={
        <>
          <p>The Wi-Fi Lounge belongs to no one: every AirVite on the Wi-Fi keeps its own copy. This only cleans up the copy on this laptop.</p>
          <p>Files you shared stop being offered when they end, whatever this says; this frees the space they take here.</p>
        </>
      }
    />
  );
}

/** How Pair confirms with another laptop: typing the code it shows, or comparing codes on both screens. */
function PairModeSetting({ value, onChange }: { value: PairedSettings["pairMode"]; onChange: (value: PairedSettings["pairMode"]) => void }) {
  return (
    <RadioSetting
      id="pair-mode"
      title="Pairing with a laptop"
      options={[
        ["ask", "Just ask", "The other person accepts, like AirDrop. Check the security code later if you like."],
        ["type", "Type the code", "This laptop shows 6 digits; type them on the other one."],
        ["compare", "Compare codes", "Both laptops show 6 digits; check they match on both."],
      ]}
      value={value}
      onChange={onChange}
      info={
        <>
          <p>Pairing checks that the two laptops are really talking to each other, and not to a device in between on the Wi-Fi.</p>
          <p>
            <strong className="font-medium text-foreground">Type the code:</strong> this laptop shows 6 digits that are never sent over the Wi-Fi.
            The other person types them, and their laptop proves it has them before anything is kept.
          </p>
          <p>
            <strong className="font-medium text-foreground">Compare codes:</strong> both laptops show 6 digits, and both people check they’re the
            same before tapping They match.
          </p>
          <p>
            <strong className="font-medium text-foreground">Just ask:</strong> the other person only accepts. Chats are just as private, but nobody checks
            for a device in between while pairing, so each chat’s menu has its security code: if it’s the same on both laptops, nobody was.
          </p>
          <p>With a code, a device in between gets through about once in a million tries.</p>
        </>
      }
    />
  );
}
/** A setting with a few choices, one at a time: a title with an info button, then a radio list, each with a line under it. */
export function RadioSetting<T extends string>({
  id,
  title,
  options,
  value,
  onChange,
  info,
}: {
  id: string;
  title: string;
  options: readonly (readonly [T, string, string])[];
  value: T;
  onChange: (value: T) => void;
  /** What the setting does, in a sheet from the info button. */
  info: ReactNode;
}) {
  const [explaining, setExplaining] = useState(false);
  return (
    <div className="mt-5">
      <div className="flex items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="text-[14px] text-muted">
          {title}
        </h3>
        <button onClick={() => setExplaining(true)} aria-label={`What ${title.toLowerCase()} does`} title="What this does" className={`${ICON_BUTTON} !size-8 text-muted`}>
          <InfoIcon size={18} />
        </button>
      </div>
      <div role="radiogroup" aria-labelledby={`${id}-title`} className="mt-1 flex flex-col gap-0.5">
        {options.map(([option, label, hint]) => {
          const on = value === option;
          return (
            <button
              key={option}
              role="radio"
              aria-checked={on}
              onClick={() => onChange(option)}
              className="-mx-3 flex items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-hover/50"
            >
              {/* A filled disc rather than a ring: no borders anywhere in LANDrop. */}
              <span aria-hidden className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full transition-colors ${on ? "bg-accent-fill" : "bg-field"}`}>
                <span className={`size-2 rounded-full bg-white transition-transform ${on ? "scale-100" : "scale-0"}`} />
              </span>
              <span className="min-w-0">
                <span className="block text-[15px]">{label}</span>
                <span className="block text-[13px] text-muted">{hint}</span>
              </span>
            </button>
          );
        })}
      </div>
      {explaining && (
        <Sheet labelledBy={`${id}-info-title`} onClose={() => setExplaining(false)}>
          <div className="px-6 pb-2 pt-3">
            <h2 id={`${id}-info-title`} className="text-[20px] font-medium tracking-tight">
              {title}
            </h2>
            <div className="mt-2 flex flex-col gap-2.5 text-[14.5px] leading-relaxed text-muted">{info}</div>
            <div className="mt-4 flex justify-end">
              <button type="button" onClick={() => setExplaining(false)} className={TEXT_BUTTON}>
                Got it
              </button>
            </div>
          </div>
        </Sheet>
      )}
    </div>
  );
}

function ChatsPage({ paired }: { paired?: { settings: PairedSettings; onChange: (change: Partial<PairedSettings>) => void } }) {
  return (
    <section aria-label="Chats" className="px-5 pb-5 pt-2">
      <LiveTypingSetting />
      <SendWaySetting />
      {paired && <LoungeCleanSetting value={paired.settings.loungeClean} onChange={(loungeClean) => paired.onChange({ loungeClean })} />}
      {/* Hidden for now: pairing always just asks (pairing.ts). Restore this to let people choose a code again.
      {paired && <PairModeSetting value={paired.settings.pairMode} onChange={(pairMode) => paired.onChange({ pairMode })} />}
      */}
    </section>
  );
}

/** What the update check in About found: a newer version's number, or why there's none to offer. */
type Check = "checking" | "current" | "offline" | "browser" | { latest: string };

/**
 * The version running, its release notes, and on the host computer a way to get the next one: it checks
 * when opened, and downloads and restarts right here. Phones and other browsers update with the host.
 */
function AboutPage({ onHostVersion }: { onHostVersion: () => Promise<string | undefined> }) {
  const host = typeof window !== "undefined" ? window.landrop : undefined;
  const update = host?.update;
  const [version, setVersion] = useState<string>();
  const [notesOpen, setNotesOpen] = useState(false);
  const [check, setCheck] = useState<Check>(update ? "checking" : "browser");
  const [state, setState] = useState<UpdateState>({ phase: "idle" });
  const [auto, setAuto] = useState<boolean>();

  /** Asks the host app; the answer arrives later, so the page never waits on it. */
  const askForUpdate = () =>
    void update
      ?.check()
      .catch(() => ({ offline: true as const }))
      .then((found) => setCheck(found?.offline ? "offline" : found?.latest ? { latest: found.latest } : "current"));
  const checkNow = () => {
    setCheck("checking");
    askForUpdate();
  };
  useEffect(() => {
    void (host?.app ? host.app.info().then((info) => info?.version) : onHostVersion())
      .catch(() => undefined)
      .then(setVersion);
    if (!update) return;
    // Downloading and ready come from the app, so a download started elsewhere shows here too.
    const stop = update.onState(setState);
    void update.get().then((now) => now && setState(now));
    void update.auto().then(setAuto);
    askForUpdate();
    return stop;
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const release = version ? releaseFor(version) : undefined;
  const percent = state.phase === "downloading" && state.total ? Math.min(100, Math.round((state.received / state.total) * 100)) : 0;

  return (
    <div className="px-5 pb-8 pt-2 md:px-8">
      <div className="flex items-center gap-4 rounded-2xl bg-field p-5">
        <span className="text-accent">
          <Logo size={48} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[19px] font-semibold">AirVite</p>
          <p className="text-[14px] tabular-nums text-muted">{version ? `Version ${version} · Build ${version.split(".").pop()}` : "Version unknown"}</p>
        </div>
      </div>

      <button
        onClick={() => setNotesOpen(true)}
        disabled={!release}
        className="mt-3 flex w-full items-center gap-4 rounded-2xl bg-field px-5 py-4 text-left hover:bg-hover disabled:opacity-40"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[16px]">What&rsquo;s new in this version</span>
          <span className="block text-[13px] text-muted">
            {release ? `${release.features.length} ${release.features.length === 1 ? "thing" : "things"} added in ${release.version}` : "No notes for this version"}
          </span>
        </span>
        <span className="-rotate-90 text-muted">
          <ChevronIcon />
        </span>
      </button>
      {notesOpen && release && <ReleaseNotes releases={[release]} current onClose={() => setNotesOpen(false)} />}

      <h3 className="mb-2 mt-7 text-[13px] font-semibold uppercase tracking-wide text-muted">Updates</h3>
      <div className="rounded-2xl bg-field p-5" role="status">
        {!update ? (
          <p className="text-[14.5px] leading-relaxed text-muted">AirVite updates on the computer running it. This device gets the new version on its own once that computer updates.</p>
        ) : state.phase === "downloading" ? (
          <>
            <p className="text-[15px] font-medium">Downloading AirVite {state.version}</p>
            <p className="mt-0.5 text-[13px] tabular-nums text-muted">{state.total ? `${percent}% · ${formatBytes(state.received)} of ${formatBytes(state.total)}` : formatBytes(state.received)}</p>
            <div role="progressbar" aria-label="Download progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="mt-3 h-2 overflow-hidden rounded-full bg-accent-fill/25">
              <div className="h-full rounded-full bg-accent-fill transition-[width] duration-300 ease-linear" style={{ width: `${Math.max(percent, 3)}%` }} />
            </div>
          </>
        ) : state.phase === "ready" ? (
          <UpdateRow title={`AirVite ${state.version} is ready`} hint="Restart now, or it updates the next time AirVite opens. Your chats stay as they are.">
            <button onClick={() => void update.install()} className={`${FILLED_BUTTON} flex items-center gap-1.5`}>
              <RestartIcon size={16} />
              Restart
            </button>
          </UpdateRow>
        ) : state.phase === "failed" || typeof check === "object" ? (
          <UpdateRow
            title={`AirVite ${state.phase === "failed" ? state.version : (check as { latest: string }).latest} is available`}
            hint={state.phase === "failed" ? `The download stopped: ${state.message}. Try again.` : "Download it here, then restart into it."}
          >
            <button onClick={() => void update.download()} className={`${FILLED_BUTTON} flex items-center gap-1.5`}>
              <InstallIcon size={16} />
              {state.phase === "failed" ? "Try again" : "Download and install"}
            </button>
          </UpdateRow>
        ) : check === "checking" ? (
          <p className="flex items-center gap-2.5 text-[14.5px] text-muted">
            <Spinner size={16} /> Checking for updates…
          </p>
        ) : (
          <UpdateRow
            title={check === "offline" ? "Couldn’t check for updates" : "AirVite is up to date"}
            hint={check === "offline" ? "Check this computer is online, then try again." : `${version ?? "This"} is the newest version.`}
          >
            <button onClick={checkNow} className={TEXT_BUTTON}>
              Check again
            </button>
          </UpdateRow>
        )}
      </div>
      {update && auto !== undefined && (
        <div className="px-1">
          <SwitchRow
            label="Update automatically"
            hint="New versions download in the background. Restart when it suits you, or it updates the next time AirVite opens."
            checked={auto}
            onChange={(on) => {
              setAuto(on);
              // Turning it on takes a waiting update straight away; the state listener shows it downloading.
              void update.auto(on).then((now) => now !== undefined && setAuto(now));
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Developer mode, in the laptop's own window only: records the log and sends issues to LANDrop's developer. */
function DevModeSetting() {
  const state = useDevMode();
  const dev = typeof window !== "undefined" ? window.landrop?.dev : undefined;
  const [on, setOn] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastNotice>();
  if (!dev || !state) return null;
  const testData = (fill: boolean) => {
    if (!dev.testData) return;
    setBusy(true);
    if (fill) setToast({ text: "Adding test data…", n: "adding", done: true });
    void dev
      .testData(fill)
      .catch(() => undefined)
      .then((said) => {
        setBusy(false);
        const ok = !!said && !said.startsWith("Couldn't");
        setToast({ text: said ?? "Couldn't change the test data", n: fill ? "added" : "removed", done: ok });
        // The window reads its chats again, with the test data in them or out.
        if (ok) setTimeout(() => location.reload(), 1500);
      });
  };
  return (
    <div className="px-5 pb-8 pt-2 md:px-8">
      <SwitchRow
        label="Developer mode"
        hint="For testing: keeps this app's log, writes crashes down, and adds a button to send issues with screenshots and the log to AirVite's developer. Off deletes what it kept here."
        checked={on ?? state.on}
        onChange={(next) => {
          setOn(next);
          void dev
            .set(next)
            .catch(() => undefined)
            .then(() => setOn(undefined));
        }}
      />
      {/* Development builds only, as the Android app's debug builds: a full history to try the app with, and out again. */}
      {state.on && state.testData && dev.testData && (
        <>
          <h3 className="mb-2 mt-7 text-[13px] font-semibold uppercase tracking-wide text-muted">Test data</h3>
          <div className="flex gap-2">
            {([["Fill with test data", true], ["Remove test data", false]] as const).map(([label, fill]) => (
              <button
                key={label}
                onClick={() => testData(fill)}
                disabled={busy}
                className="h-11 flex-1 rounded-full bg-chip-on px-4 text-[14.5px] font-semibold text-chip-on-ink transition-[filter] hover:brightness-95 active:scale-[0.99] disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-2.5 text-[13px] leading-snug text-muted">
            Adds 36 devices that aren&rsquo;t really here, each with a chat from one message to 2,000, ten groups of them and 800 Wi-Fi Lounge messages, with
            replies, edits, deleted ones and unread ones, Lounge files in each state, and files kept here to open, a zip among them. None of it leaves
            this computer. All of it comes out with Remove test data.
          </p>
        </>
      )}
      <Toast notice={toast} onGone={() => setToast(undefined)} />
    </div>
  );
}

function UpdateRow({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-[15px] font-medium">{title}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-muted">{hint}</p>
      </div>
      {children}
    </div>
  );
}
