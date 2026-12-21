"use client";

import { useEffect, useState } from "react";
import type { CopiedHistory } from "./host-update";
import { ClipboardIcon, CloseIcon, FILLED_BUTTON, ICON_BUTTON, ImageIcon } from "./ui";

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

export type CopyOffer = { kind: "text" | "image"; at: number; send: () => void; skip: () => void };

/**
 * Text or a picture just copied on this computer, in another app, to send in a tap: the newest entry of the host app's
 * clipboard history, while it's fresh. Only in the laptop app's own window, which can watch the clipboard; a browser
 * tab can't without asking every time. Sent or put aside, a copy isn't offered again.
 */
export function useCopyOffer(sendText: (text: string) => void, sendPicture: (file: File) => void, onProblem: (text: string) => void): CopyOffer | undefined {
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
      void (bridge.picture?.(entry.id) ?? Promise.resolve(undefined))
        .catch(() => undefined)
        .then((data) => {
          if (!data) return onProblem("That picture is no longer on this computer");
          const jpeg = entry.image!.endsWith(".jpg");
          sendPicture(new File([new Uint8Array(data)], jpeg ? "Copied image.jpg" : "Copied image.png", { type: jpeg ? "image/jpeg" : "image/png" }));
        });
    },
  };
}

/** Above the message box: what was just copied, with Send and ✕. */
export function CopyOfferStrip({ offer }: { offer: CopyOffer }) {
  const minutes = Math.floor((Date.now() - offer.at) / 60_000);
  return (
    <div className="mx-12 flex items-center gap-3 rounded-2xl bg-panel p-2 md:bg-field dark:bg-field">
      <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-bar text-chip-on-ink">
        {offer.kind === "text" ? <ClipboardIcon size={20} /> : <ImageIcon size={20} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold">{offer.kind === "text" ? "Text you copied" : "Image you copied"}</p>
        <p className="truncate text-[12px] text-muted">{minutes < 1 ? "Just now" : `${minutes} min ago`}</p>
      </div>
      <button onClick={offer.send} className={`${FILLED_BUTTON} rounded-full px-4 py-2`}>
        Send
      </button>
      <button onClick={offer.skip} aria-label="Not now" className={ICON_BUTTON}>
        <CloseIcon size={18} />
      </button>
    </div>
  );
}
