"use client";

import { useId, useState } from "react";
import { FILLED_BUTTON, Sheet, StreamIcon } from "./ui";

/**
 * Marks a file streamed from its sender's device rather than uploaded; pressing it says what that means.
 * `look` places it: on a photo or video (a dark chip that reads on any picture), in the dark media header,
 * in a file viewer's bar, or in a row.
 */
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

export function StreamInfo({
  name,
  own,
  senderName,
  look,
  stopped,
  allow = () => true,
}: {
  name: string;
  own: boolean;
  senderName: string;
  look: "media" | "header" | "bar" | "row";
  /** In the media header: stopped by its sender (red) rather than streaming (green), as the bubble's strip. */
  stopped?: boolean;
  /** False when the press was really the end of a long press or swipe. */
  allow?: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  return (
    <>
      <button
        onClick={(e) => {
          e.stopPropagation();
          if (allow()) setOpen(true);
        }}
        aria-label="Streamed, not uploaded: what this means"
        title="Streamed, not uploaded"
        className={
          look === "media"
            ? "absolute left-2 top-2 flex size-7 items-center justify-center rounded-full bg-black/50 text-white"
            : look === "header"
              ? `flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-white/10 ${stopped ? "text-danger" : "text-online"}`
              : look === "bar"
                ? "flex size-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
                : own
                  ? // The accent would vanish on your own solid bubble: its ink there.
                    "flex size-8 shrink-0 items-center justify-center rounded-full hover:bg-black/10"
                  : "flex size-8 shrink-0 items-center justify-center rounded-full text-accent hover:bg-black/5 dark:hover:bg-black/20"
        }
      >
        <StreamIcon size={look === "header" ? 22 : look === "bar" ? 20 : 16} />
      </button>
      {open && (
        // React passes a portal's events up to its parents: a bubble's would take a press here for a long press on it.
        <span className="contents" onPointerDown={stop} onPointerUp={stop} onPointerMove={stop} onClick={stop} onContextMenu={stop}>
        <Sheet labelledBy={titleId} onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-3 px-6 pt-4 pb-2 text-foreground">
            <span className="flex size-11 items-center justify-center rounded-full bg-accent-fill text-white">
              <StreamIcon size={22} />
            </span>
            <h2 id={titleId} className="text-[17px] font-medium">
              Streamed, not uploaded
            </h2>
            <p className="text-[14.5px] leading-relaxed text-muted">
              {own
                ? `${name} stays on this device. Whoever opens it gets it straight from here, piece by piece, so nothing was uploaded. Keep AirVite open: when this device goes offline, the file leaves the chat.`
                : `${name} wasn't uploaded. It stays on ${senderName} and comes straight from there when you open it. Save a copy if you want to keep it: it leaves the chat when they go offline.`}
            </p>
            <button onClick={() => setOpen(false)} className={`${FILLED_BUTTON} mt-2 self-end`}>
              OK
            </button>
          </div>
        </Sheet>
        </span>
      )}
    </>
  );
}
