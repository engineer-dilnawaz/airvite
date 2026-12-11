"use client";

import { useEffect, useRef, useState } from "react";
import type { PairMode } from "@landrop/protocol";
import { copyText, CopyIcon, FILLED_BUTTON, ICON_BUTTON, Sheet, Spinner, TEXT_BUTTON, TickIcon } from "./ui";

/** A pairing in progress on this laptop, as its window shows it. */
export interface Pairing {
  requestId: string;
  /** The other laptop's name. */
  name: string;
  mode: PairMode;
  /** This laptop asked; otherwise the other one did. */
  asker: boolean;
  /** The step to check or type the code has opened. In type mode only the side showing the code gets digits. */
  ready?: boolean;
  digits?: string;
  /** Type mode, on the showing side: a wrong code was typed, so this is a new one. */
  newCode?: boolean;
  /** Wrong codes typed so far leave this many tries. */
  triesLeft?: number;
  /** This side said the digits match and waits for the other. */
  confirmed?: boolean;
  /** This side tapped Allow on an incoming request. */
  allowed?: boolean;
}

/** The six digits, large, in two groups of three so they're easy to compare and read out. */
export function Digits({ digits }: { digits: string }) {
  return (
    <p aria-label={`Code ${digits.split("").join(" ")}`} className="my-4 text-center font-mono text-[40px] font-medium tracking-[0.18em] tabular-nums">
      {digits.slice(0, 3)} {digits.slice(3)}
    </p>
  );
}

/** Copies the code to type, and shows a tick for a moment once it has. */
function CopyCode({ digits }: { digits: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button type="button" onClick={() => copyText(digits) && setCopied(true)} className={ICON_BUTTON} aria-label={copied ? "Code copied" : "Copy the code"} title={copied ? "Copied" : "Copy the code"}>
      <span aria-live="polite" className={copied ? "text-accent" : undefined}>
        {copied ? <TickIcon /> : <CopyIcon />}
      </span>
    </button>
  );
}

/**
 * Pairing with another laptop, from this one: it asks as soon as it opens (confirming the way Settings says), then
 * shows the code. Closing it before the end cancels the request on both laptops.
 */
export function PairSheet({
  name,
  pairing,
  onStart,
  onMatch,
  onClose,
}: {
  name: string;
  pairing?: Pairing;
  onStart: () => void;
  onMatch: (match: boolean) => void;
  onClose: () => void;
}) {
  // Once per sheet, even if React runs effects twice in development.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    onStart();
  }, [onStart]);
  return (
    <Sheet labelledBy="pair-title" onClose={onClose}>
      <div className="px-6 pb-2 pt-3">
        <h2 id="pair-title" className="text-[20px] font-medium tracking-tight">
          {pairing?.mode === "ask" ? `Connect with ${name}` : `Pair with ${name}`}
        </h2>
        {!pairing?.digits ? (
          <p className="mt-4 flex items-center gap-2.5 text-[15px] text-muted">
            <Spinner size={14} /> {pairing?.mode === "ask" ? `Waiting for ${name} to accept…` : `Waiting for ${name} to allow it…`}
          </p>
        ) : pairing.mode === "type" ? (
          <>
            <p className="mt-1 text-[14px] text-muted">
              {pairing.newCode ? `That code was wrong. Type this new one on ${name}:` : `Type this code on ${name}:`}
            </p>
            <div className="flex items-center justify-center gap-2">
              <Digits digits={pairing.digits} />
              <CopyCode digits={pairing.digits} />
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-[14px] text-muted">Do these digits match the ones on {name}?</p>
            <Digits digits={pairing.digits} />
            {pairing.confirmed && <p className="text-center text-[14px] text-muted">Waiting for {name} to check too…</p>}
          </>
        )}
        <div className="mt-4 flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className={TEXT_BUTTON}>
            Cancel
          </button>
          {pairing?.digits && pairing.mode === "compare" && !pairing.confirmed && (
            <>
              <button type="button" onClick={() => onMatch(false)} className={TEXT_BUTTON}>
                They don’t
              </button>
              <button type="button" onClick={() => onMatch(true)} className={FILLED_BUTTON}>
                They match
              </button>
            </>
          )}
        </div>
      </div>
    </Sheet>
  );
}
