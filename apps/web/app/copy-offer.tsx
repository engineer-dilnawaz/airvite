"use client";

import { useEffect, useState } from "react";
import type { CopiedHistory } from "./host-update";
import { ClipboardIcon, CloseIcon, ImageIcon } from "./ui";

/** Something copied this long ago or more is no longer "just copied", as on the phones. */
const FRESH_MS = 3 * 60_000;
const HANDLED_KEY = "landrop.copyOffer.handled";

/**
 * When this window last put something on the clipboard itself (a Copy button, or ⌘C on a message): what the host app
 * records around then is AirVite's own copy, not one to offer back.
 */
let ownCopyAt = 0;
export const markOwnCopy = () => {
  ownCopyAt = Date.now();
};
if (typeof document !== "undefined") document.addEventListener("copy", markOwnCopy, true);
const isOwn = (at: number) => at >= ownCopyAt - 500 && at - ownCopyAt < 3000;

/** A copy is told apart by its entry and when it was copied: the same text copied again later is a new copy. */
const keyOf = (entry: { id: string; at: number }) => `${entry.id}@${entry.at}`;
function handled(): string[] {
  try {
    const kept = JSON.parse(localStorage.getItem(HANDLED_KEY) ?? "[]") as unknown;
    return Array.isArray(kept) ? kept.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}
function markHandled(key: string) {
  try {
    localStorage.setItem(HANDLED_KEY, JSON.stringify([key, ...handled().filter((k) => k !== key)].slice(0, 50)));
  } catch {
    // Not remembered: it's still put aside until the window reloads.
  }
}

export type CopyOffer = {
  kind: "text" | "image";
  at: number;
  send: () => void;
  skip: () => void;
  /** Into the message box instead of sending it: the words after what's typed, a picture among what's picked. */
  paste: () => void;
};

/**
 * Text or a picture just copied on this computer, in another app, to send in a tap: the newest entry of the host app's
 * clipboard history, while it's fresh. Only in the laptop app's own window, which can watch the clipboard; a browser
 * tab can't without asking every time. Sent or put aside, a copy isn't offered again.
 */
export function useCopyOffer(
  sendText: (text: string) => void,
  sendPicture: (file: File) => void,
  onProblem: (text: string) => void,
  pasteText: (text: string) => void,
  pastePicture: (file: File) => void,
): CopyOffer | undefined {
  const bridge = typeof window === "undefined" ? undefined : window.landrop?.clipboard;
  const [history, setHistory] = useState<CopiedHistory>();
  const [now, setNow] = useState(() => Date.now());
  const [, setSkipped] = useState(0);
  useEffect(() => {
    if (!bridge) return;
    void bridge.get().then((state) => state && setHistory(state));
    return bridge.onState((state) => {
      setNow(Date.now());
      setHistory(state);
    });
  }, [bridge]);

  const newest = history?.on ? history.items[0] : undefined;
  const fresh = newest && now - newest.at < FRESH_MS && (!!newest.image || !!newest.text.trim()) ? newest : undefined;
  if (fresh && isOwn(fresh.at) && !handled().includes(keyOf(fresh))) markHandled(keyOf(fresh));
  const entry = fresh && !handled().includes(keyOf(fresh)) ? fresh : undefined;

  // "Just now" turns into "2 min ago", and the offer goes once it's no longer fresh.
  useEffect(() => {
    if (!entry) return;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [entry]);

  if (!entry || !bridge) return undefined;
  /** The copied picture as a file, read from the laptop app; undefined (and said) once it's gone. */
  const picture = () =>
    (bridge.picture?.(entry.id) ?? Promise.resolve(undefined))
      .catch(() => undefined)
      .then((data) => {
        if (!data) return void onProblem("That picture is no longer on this computer");
        const jpeg = entry.image!.endsWith(".jpg");
        return new File([new Uint8Array(data)], jpeg ? "Copied image.jpg" : "Copied image.png", { type: jpeg ? "image/jpeg" : "image/png" });
      });
  const putAside = () => {
    markHandled(keyOf(entry));
    setSkipped((n) => n + 1);
  };
  return {
    kind: entry.image ? "image" : "text",
    at: entry.at,
    skip: putAside,
    send: () => {
      putAside();
      if (!entry.image) return sendText(entry.text);
      void picture().then((file) => file && sendPicture(file));
    },
    paste: () => {
      putAside();
      if (!entry.image) return pasteText(entry.text);
      void picture().then((file) => file && pastePicture(file));
    },
  };
}

/** "Just now", "5 min ago", "2 h ago", as the phones say how long ago something was copied. */
export function ago(at: number) {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ago`;
}

/**
 * Above the message box while it isn't being typed in, as on the phones: what was just copied, with Send and ✕. A
 * squircle card on the composer's colour, a 44 tile with its kind, what it is and how long ago, Send and ✕.
 */
export function CopyOfferCard({ offer }: { offer: CopyOffer }) {
  return (
    <div className="flex items-center bg-panel p-2 sq-22 dark:bg-field">
      <span aria-hidden className="flex size-11 shrink-0 items-center justify-center bg-bar text-chip-on-ink sq-12">
        {offer.kind === "text" ? <ClipboardIcon size={20} /> : <ImageIcon size={20} />}
      </span>
      <div className="m3 ml-3 min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold text-foreground">{offer.kind === "text" ? "Text you copied" : "Image you copied"}</p>
        <p className="truncate text-[12px] text-muted">{ago(offer.at)}</p>
      </div>
      <button onClick={offer.send} className="m3 pill shrink-0 bg-accent-fill px-4 py-2 text-[14px] font-semibold text-white transition-[filter] hover:brightness-95">
        Send
      </button>
      <button onClick={offer.skip} aria-label="Not now" title="Not now" className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover">
        <CloseIcon size={18} />
      </button>
    </div>
  );
}
