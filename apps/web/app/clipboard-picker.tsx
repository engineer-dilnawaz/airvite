"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import type { SharedClip } from "@landrop/protocol";
import { ago, useCopiedHere, useHistoryPicture, useNow } from "./clipboard";
import { BackIcon, ClipboardIcon, CloseIcon, ImageIcon, LinkIcon, SearchIcon, Segmented, useEscape } from "./ui";

/** What a chosen entry puts in the message box: words, or a picture to add to what's picked. */
export type ClipPick = { text: string } | { picture: () => Promise<File | undefined> };

/** Whether the + can offer Clipboard here: the host's window has its history; any window may have clips shared with it. */
export function hasClipboard(clips: SharedClip[], selfId: string | undefined): boolean {
  return (typeof window !== "undefined" && !!window.landrop?.clipboard) || clips.some((c) => c.deviceId !== selfId);
}

/** A copied link on its own, shown with the link mark. */
const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());

/** Searching for one of these words finds pictures, which have no words of their own. */
const PICTURE_WORDS = "picture image photo screenshot";

/** The picture's kind from its first bytes: the host app hands over PNG or JPEG bytes without saying which. */
function pictureType(data: Uint8Array): string {
  return data[0] === 0xff && data[1] === 0xd8 ? "image/jpeg" : "image/png";
}

/** A name for a picture taken from the clipboard, so several can be told apart in the chat. */
function pictureName(type: string): string {
  const stamp = new Date().toLocaleString([], { dateStyle: "short", timeStyle: "medium" }).replace(/[/:]/g, ".");
  return `Clipboard picture ${stamp}.${type === "image/jpeg" ? "jpg" : "png"}`;
}

type Tab = "copied" | "shared";
type Bridge = NonNullable<Window["landrop"]>["clipboard"];

/**
 * The Clipboard picker, opened from Clipboard in the + sheet, as the phones' one: this computer's copies (Copied) and
 * what other devices shared (Shared), newest first, searchable. Choosing an entry closes it and puts the entry in the
 * message box: words into the draft, a picture into what's picked. Nothing sends until Send.
 */
export function ClipboardPicker({
  clips,
  selfId,
  nameOf,
  pictureUrl,
  onPick,
  onClose,
}: {
  clips: SharedClip[];
  selfId?: string;
  nameOf: (deviceId: string) => string;
  /** Where a shared picture is fetched from. */
  pictureUrl: (id: string) => string;
  onPick: (pick: ClipPick) => void;
  onClose: () => void;
}) {
  useEscape(onClose);
  const [history, bridge] = useCopiedHere();
  // Only the host's window has a history of its own; elsewhere Shared is all there is, so it starts there.
  const [tab, setTab] = useState<Tab>(bridge ? "copied" : "shared");
  const [query, setQuery] = useState("");
  const now = useNow();
  const q = query.trim().toLowerCase();
  const matches = (text: string, picture: boolean) => !q || text.toLowerCase().includes(q) || (picture && PICTURE_WORDS.includes(q));

  const copied = [...(history?.items ?? [])].sort((a, b) => b.at - a.at).filter((c) => matches(c.text, !!c.image));
  const shared = clips
    .filter((c) => c.deviceId !== selfId)
    .sort((a, b) => b.at - a.at)
    .filter((c) => matches(c.text, !!c.image));

  const choose = (pick: ClipPick) => {
    onClose();
    onPick(pick);
  };
  const copiedPicture = (id: string) => async () => {
    const data = await bridge?.picture?.(id).catch(() => undefined);
    if (!data) return undefined;
    const type = pictureType(data);
    return new File([new Uint8Array(data)], pictureName(type), { type });
  };
  const sharedPicture = (c: SharedClip) => async () => {
    const blob = await fetch(pictureUrl(c.id))
      .then((r) => (r.ok ? r.blob() : undefined))
      .catch(() => undefined);
    if (!blob) return undefined;
    const type = c.image?.mimeType ?? (blob.type || "image/png");
    return new File([blob], pictureName(type), { type });
  };

  /** What shows when the tab has nothing to list. */
  const empty: [string, string] | undefined =
    tab === "copied"
      ? !history?.on
        ? ["Clipboard history is off", "Turn it on in Clipboard settings."]
        : !history.items.length
          ? ["Nothing copied yet", "What you copy shows here."]
          : !copied.length
            ? ["No matches", ""]
            : undefined
      : !clips.some((c) => c.deviceId !== selfId)
        ? ["Nothing shared with you", "Clips other devices share show here."]
        : !shared.length
          ? ["No matches", ""]
          : undefined;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Clipboard" className="fixed inset-0 z-50">
      <div className="flex size-full flex-col bg-app">
        <div className="shrink-0 bg-panel pt-[env(safe-area-inset-top)]">
          {/* The same width as the list under it: the window's middle, as other full-screen views on computers. */}
          <div className="mx-auto w-full max-w-3xl">
            <header className="flex h-16 items-center pl-1 pr-2">
              <button onClick={onClose} aria-label="Back" className="flex size-12 shrink-0 items-center justify-center rounded-full text-foreground">
                <BackIcon />
              </button>
              <h2 className="m3 min-w-0 flex-1 truncate text-[22px] font-bold">Clipboard</h2>
            </header>
            <div>
              <label className="mx-4 flex h-10 items-center gap-2.5 sq-16 bg-field px-3 text-muted transition-colors focus-within:bg-hover">
                <SearchIcon size={18} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search"
                  aria-label="Search clipboard"
                  className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted select-text [-webkit-user-select:text]"
                />
                {query && (
                  <button
                    onClick={() => setQuery("")}
                    aria-label="Clear search"
                    className="flex size-6 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-panel hover:text-foreground"
                  >
                    <CloseIcon size={14} />
                  </button>
                )}
              </label>
              <h3 id="clipboard-picker-tab" className="sr-only">
                Which clipboard
              </h3>
              <Segmented
                label="clipboard-picker-tab"
                options={[
                  ["copied", "Copied"],
                  ["shared", "Shared"],
                ]}
                value={tab}
                onChange={setTab}
                className="mx-3 my-2.5"
              />
            </div>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-3 py-3">
            {empty ? (
              <Empty key={`${tab}-${empty[0]}`} title={empty[0]} body={empty[1]} />
            ) : (
              // Keyed by tab, so switching tabs rises the rows in again.
              <ul key={tab} className="flex flex-col gap-2 pb-4">
                {tab === "copied"
                  ? copied.map((c, i) => (
                      <Row
                        key={c.id}
                        index={i}
                        text={c.text}
                        picture={c.image ? { from: c.id, bridge } : undefined}
                        meta={ago(c.at, now)}
                        onClick={() => choose(c.image ? { picture: copiedPicture(c.id) } : { text: c.text })}
                      />
                    ))
                  : shared.map((c, i) => (
                      <Row
                        key={c.id}
                        index={i}
                        text={c.text}
                        picture={c.image ? { url: pictureUrl(c.id) } : undefined}
                        meta={`${ago(c.at, now)} · From ${nameOf(c.deviceId)}`}
                        onClick={() => choose(c.image ? { picture: sharedPicture(c) } : { text: c.text })}
                      />
                    ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** One entry: its words (up to three lines), a link with its mark, or a picture's thumbnail; when, and from whom. */
function Row({
  index,
  text,
  picture,
  meta,
  onClick,
}: {
  index: number;
  text: string;
  /** This computer's copied picture (read through the host app as it scrolls into view), or a shared one's link. */
  picture?: { from: string; bridge: Bridge | undefined } | { url: string };
  meta: string;
  onClick: () => void;
}) {
  const fromHere = picture && "from" in picture ? picture : undefined;
  const [ref, historyUrl] = useHistoryPicture(fromHere?.from ?? "", !!fromHere, fromHere?.bridge);
  const src = picture && ("url" in picture ? picture.url : historyUrl);
  const link = !picture && isLink(text);
  return (
    <li ref={ref} className="attach-row" style={{ animationDelay: `${35 * Math.min(index, 12)}ms` }}>
      <button onClick={onClick} className="flex w-full items-center gap-3 rounded-[22px] bg-panel px-4 py-3 text-left transition-colors hover:bg-hover">
        {picture ? (
          <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-field text-muted">
            {src ? (
              // eslint-disable-next-line @next/next/no-img-element -- served by the LAN host or read from this computer
              <img src={src} alt="" className="size-full object-cover" />
            ) : (
              <ImageIcon size={22} />
            )}
          </span>
        ) : (
          link && (
            <span className="shrink-0 text-muted">
              <LinkIcon />
            </span>
          )
        )}
        <span className="min-w-0 flex-1">
          <span className={`block text-[15px] text-foreground ${picture ? "font-medium" : "line-clamp-3 whitespace-pre-wrap break-words"}`}>{picture ? "Picture" : text.trim()}</span>
          <span className="mt-0.5 block truncate text-[13px] text-muted">{meta}</span>
        </span>
      </button>
    </li>
  );
}

/** A tab with nothing to list: a soft round mark and a line or two, in the middle. */
function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="note-in flex flex-col items-center px-6 pt-20 text-center">
      <span className="flex size-20 items-center justify-center rounded-full bg-panel text-muted">
        {title === "No matches" ? <SearchIcon size={30} /> : <ClipboardIcon size={30} />}
      </span>
      <p className="mt-4 text-[17px] font-semibold text-foreground">{title}</p>
      {body && <p className="mt-1 text-[14px] text-muted">{body}</p>}
    </div>
  );
}
