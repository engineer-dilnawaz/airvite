"use client";

import { useEffect, useRef, useState } from "react";
import type { CopiedHistory } from "./host-update";
import { MediaViewer } from "./media-viewer";
import { ClipboardIcon, CloseIcon, ImageIcon, Marquee } from "./ui";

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
/** The copy put aside from above the message box (✕ or dragged down), which Show copied in the chat menu brings back. */
let dismissedKey: string | undefined;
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
  /** What it says (a picture says nothing). */
  text: string;
  /** A picture's bytes, read from the laptop app. */
  picture?: () => Promise<Uint8Array | undefined>;
  /** Put aside from above the message box: nothing shows until Show copied in the chat menu brings it back. */
  dismissed?: { restore: () => void };
  send: () => void;
  skip: () => void;
  /** As skip, from above the message box: Show copied can bring it back. */
  dismiss: () => void;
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
  const entry = fresh && (!handled().includes(keyOf(fresh)) || dismissedKey === keyOf(fresh)) ? fresh : undefined;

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
  const restore = () => {
    dismissedKey = undefined;
    try {
      localStorage.setItem(HANDLED_KEY, JSON.stringify(handled().filter((k) => k !== keyOf(entry))));
    } catch {
      // Not remembered: it shows anyway, below.
    }
    setSkipped((n) => n + 1);
  };
  return {
    kind: entry.image ? "image" : "text",
    at: entry.at,
    text: entry.text,
    picture: entry.image && bridge.picture ? () => bridge.picture!(entry.id) : undefined,
    dismissed: dismissedKey === keyOf(entry) ? { restore } : undefined,
    skip: putAside,
    dismiss: () => {
      dismissedKey = keyOf(entry);
      putAside();
    },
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
 * squircle card on the composer's colour: a 44 tile with its kind (a picture shows itself, clicked to see it full
 * screen), what it is and how long ago, what it says on one line that scrolls by when it's long, Send and ✕. Dragged
 * down, it follows the pointer, and let go far enough it slides out and goes, as ✕ does.
 */
export function CopyOfferCard({ offer }: { offer: CopyOffer }) {
  const url = useOfferPicture(offer.picture, offer.at);
  const [viewing, setViewing] = useState(false);
  const [drag, setDrag] = useState(0);
  const [held, setHeld] = useState(false);
  const [gone, setGone] = useState(false);
  const from = useRef<{ y: number; at: number }>(undefined);
  const [height, setHeight] = useState(60);
  // Brought back by Show copied: in place again.
  const dismissed = !!offer.dismissed;
  const [wasDismissed, setWasDismissed] = useState(dismissed);
  if (wasDismissed !== dismissed) {
    setWasDismissed(dismissed);
    if (!dismissed) {
      setDrag(0);
      setGone(false);
    }
  }
  const words = offer.kind === "text" ? offer.text.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  const when = ago(offer.at);
  const letGo = (velocity: number) => {
    from.current = undefined;
    setHeld(false);
    if (drag > 32 || velocity > 1.2) {
      setDrag(height);
      setGone(true);
      // Slid the rest of the way out first, then put aside (which closes the room it took).
      setTimeout(offer.dismiss, 140);
    } else setDrag(0);
  };
  return (
    <div
      onPointerDown={(e) => {
        // Buttons and the picture keep their clicks; the rest of the card drags.
        // (The full view is in a portal: its events pass through here too, and are its own.)
        if (e.button !== 0 || !e.currentTarget.contains(e.target as Node) || (e.target as HTMLElement).closest("button")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { y: e.clientY, at: e.timeStamp };
        setHeight(e.currentTarget.offsetHeight || 60);
        setHeld(true);
      }}
      onPointerMove={(e) => from.current && setDrag(Math.max(0, e.clientY - from.current.y))}
      onPointerUp={(e) => from.current && letGo(drag / Math.max(1, e.timeStamp - from.current.at))}
      onPointerCancel={() => {
        from.current = undefined;
        setHeld(false);
        setDrag(0);
      }}
      style={{
        transform: `translateY(${drag}px)`,
        opacity: 1 - Math.min(1, drag / height),
        transition: held ? "none" : gone ? "transform 140ms linear, opacity 140ms linear" : "transform 178ms var(--spring-1-1500), opacity 178ms var(--spring-1-1500)",
      }}
      className="flex touch-none select-none items-center bg-panel p-2 sq-22 dark:bg-field"
    >
      {url ? (
        <button onClick={() => setViewing(true)} aria-label="View the picture" title="View the picture" className="size-11 shrink-0 overflow-hidden bg-bar sq-12">
          {/* eslint-disable-next-line @next/next/no-img-element -- read from this computer */}
          <img src={url} alt="" draggable={false} className="size-full object-cover" />
        </button>
      ) : (
        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center bg-bar text-chip-on-ink sq-12">
          {offer.kind === "text" ? <ClipboardIcon size={20} /> : <ImageIcon size={20} />}
        </span>
      )}
      <div className="m3 ml-3 min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold text-foreground">
          {offer.kind === "text" ? "Text you copied" : "Image you copied"} · {when === "Just now" ? "just now" : when}
        </p>
        {words && <Marquee className="text-[12px] text-muted">{words}</Marquee>}
      </div>
      <button onClick={offer.send} className="m3 pill shrink-0 bg-accent-fill px-4 py-2 text-[14px] font-semibold text-white transition-[filter] hover:brightness-95">
        Send
      </button>
      <button onClick={offer.dismiss} aria-label="Not now" title="Not now" className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover">
        <CloseIcon size={18} />
      </button>
      {viewing && url && (
        <MediaViewer
          items={[{ id: "copied", name: "Copied image", kind: "image", src: url, title: "You", when: when }]}
          startId="copied"
          canCopy={false}
          onClose={() => setViewing(false)}
        />
      )}
    </div>
  );
}

/** A copied picture's bytes as a URL for the tile and the full view, let go with the card. */
function useOfferPicture(read: (() => Promise<Uint8Array | undefined>) | undefined, at: number) {
  const [picture, setPicture] = useState<{ at: number; url: string }>();
  useEffect(() => {
    if (!read) return;
    let gone = false;
    let made: string | undefined;
    void read()
      .then((data) => {
        if (gone || !data) return;
        made = URL.createObjectURL(new Blob([new Uint8Array(data)]));
        setPicture({ at, url: made });
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
    // Read once per copy: the function is made anew each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!read, at]);
  return read && picture?.at === at ? picture.url : undefined;
}
