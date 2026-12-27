"use client";

import { useEffect, useState } from "react";
import type { CopiedHistory } from "./host-update";
import { MediaViewer } from "./media-viewer";
import { ClipboardIcon, FILLED_BUTTON, FullScreenIcon, ImageIcon, Sheet, TEXT_BUTTON } from "./ui";

/** Something copied this long ago or more is no longer "just copied", as on the phones. */
const FRESH_MS = 3 * 60_000;
const HANDLED_KEY = "landrop.copyOffer.handled";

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
 * Text or a picture just copied on this computer, in AirVite or another app, as on the phones, to send in a tap: the newest entry of the host app's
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
 * What was just copied, as a card in the stack over the message box (the phones' SendOffer): a 44 tile with its kind (a
 * picture shows itself), what it is and how long ago, and its first line cut with "…"; tapped, it goes into the message
 * (words into the box, a picture into what's picked). The ↗ reads all of it, or sees the picture full screen. It isn't
 * put aside: the stack folds away instead. `stacked`: with others, beside the Track.
 */
export function CopyOfferCard({ offer, stacked = false }: { offer: CopyOffer; stacked?: boolean }) {
  const url = useOfferPicture(offer.picture, offer.at);
  const [viewing, setViewing] = useState(false);
  const [reading, setReading] = useState(false);
  // Its first line with anything on it, as the phones show it.
  const words = offer.kind === "text" ? (offer.text.split("\n").find((line) => line.trim())?.trim().slice(0, 200) ?? "") : "";
  const when = ago(offer.at);
  return (
    <div className={`flex h-full select-none items-center pr-2 ${stacked ? "pl-3" : "pl-2"}`}>
      {/* The tile and its words are one: tapped, it goes into the message. */}
      <button
        onClick={offer.paste}
        aria-label={offer.kind === "text" ? "Paste into the message" : "Add to the message"}
        className="flex min-w-0 flex-1 items-center text-left sq-14 transition-colors hover:bg-hover"
      >
        {url ? (
          <span className="size-11 shrink-0 overflow-hidden bg-bar sq-12">
            {/* eslint-disable-next-line @next/next/no-img-element -- read from this computer */}
            <img src={url} alt="" draggable={false} className="size-full object-cover" />
          </span>
        ) : (
          <span aria-hidden className="flex size-11 shrink-0 items-center justify-center bg-bar text-chip-on-ink sq-12">
            {offer.kind === "text" ? <ClipboardIcon size={20} /> : <ImageIcon size={20} />}
          </span>
        )}
        <span className="m3 ml-3 min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold text-foreground">
            {offer.kind === "text" ? "Text you copied" : "Image you copied"} · {when === "Just now" ? "just now" : when}
          </span>
          {words && <span className="block truncate text-[12px] text-muted">{words}</span>}
        </span>
      </button>
      {(words || url) && (
        <button
          onClick={() => (url ? setViewing(true) : setReading(true))}
          aria-label={url ? "View the picture" : "Read all of it"}
          title={url ? "View the picture" : "Read all of it"}
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover"
        >
          <FullScreenIcon size={20} />
        </button>
      )}
      {reading && offer.kind === "text" && (
        <Sheet label="Text you copied" onClose={() => setReading(false)}>
          <h2 className="px-6 pt-2 text-[17px] font-medium">Text you copied</h2>
          <p className="px-6 text-[13px] text-muted">{offer.text.length.toLocaleString()} characters</p>
          <p className="max-h-[420px] select-text overflow-auto whitespace-pre-wrap break-words px-6 py-2 text-[16px] leading-6 text-foreground">{offer.text}</p>
          <div className="flex justify-end gap-2 px-6 py-3">
            <button onClick={() => setReading(false)} className={TEXT_BUTTON}>
              Close
            </button>
            <button
              onClick={() => {
                setReading(false);
                offer.paste();
              }}
              className={`${FILLED_BUTTON} sq-12`}
            >
              Paste into message
            </button>
          </div>
        </Sheet>
      )}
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
