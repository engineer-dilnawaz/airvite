"use client";

import { useEffect, useRef, useState } from "react";
import { fillCode, triesLeftText } from "./pair-code";
import { Digits, type Pairing } from "./pair-sheet";
import { FILLED_BUTTON, formatBytes, Sheet, Spinner, TEXT_BUTTON } from "./ui";

/**
 * Another laptop asks to pair, as a popup: Allow or Decline, then the digits to compare or the code to type. Later (or
 * closing it) only hides it: the request still waits, and its alert in Alerts opens it again.
 */
export function PairRequestSheet({
  pairing,
  onAllow,
  onMatch,
  onDigits,
  onLater,
}: {
  pairing: Pairing;
  onAllow: (allow: boolean) => void;
  onMatch: (match: boolean) => void;
  onDigits: (digits: string) => void;
  onLater: () => void;
}) {
  const [code, setCode] = useState("");
  const { name, mode, digits, triesLeft } = pairing;
  const later = (
    <button type="button" onClick={onLater} className={TEXT_BUTTON}>
      Later
    </button>
  );
  return (
    <Sheet labelledBy="pair-request-title" onClose={onLater}>
      <div className="px-6 pb-2 pt-3">
        <h2 id="pair-request-title" className="text-[20px] font-medium tracking-tight">
          {mode === "ask" ? `${name} wants to connect` : `${name} wants to pair`}
        </h2>
        {mode === "ask" ? (
          // AirDrop's way: accept or decline, and that's all. The security code waits in the chat's menu.
          !pairing.allowed ? (
            <>
              <p className="mt-1 text-[14px] text-muted">You’ll be able to chat and send files to each other, on any Wi-Fi you’re both on.</p>
              <div className="mt-4 flex justify-end gap-2">
                {later}
                <button type="button" onClick={() => onAllow(false)} className={TEXT_BUTTON}>
                  Decline
                </button>
                <button type="button" onClick={() => onAllow(true)} className={FILLED_BUTTON}>
                  Accept
                </button>
              </div>
            </>
          ) : (
            <p className="mt-4 flex items-center gap-2.5 pb-2 text-[15px] text-muted">
              <Spinner size={14} /> Connecting…
            </p>
          )
        ) : !pairing.allowed ? (
          <>
            <p className="mt-1 text-[14px] text-muted">
              {mode === "compare" ? "You’ll both check that the same 6 digits show." : `You’ll type the 6 digits shown on ${name}.`}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              {later}
              <button type="button" onClick={() => onAllow(false)} className={TEXT_BUTTON}>
                Decline
              </button>
              <button type="button" onClick={() => onAllow(true)} className={FILLED_BUTTON}>
                Allow
              </button>
            </div>
          </>
        ) : !pairing.ready ? (
          <>
            <p className="mt-4 flex items-center gap-2.5 text-[15px] text-muted">
              <Spinner size={14} /> Getting the code…
            </p>
            <div className="mt-4 flex justify-end">{later}</div>
          </>
        ) : mode === "compare" && digits ? (
          <>
            <p className="mt-1 text-[14px] text-muted">Do these digits match the ones on {name}?</p>
            <Digits digits={digits} />
            {pairing.confirmed ? (
              <p className="text-center text-[14px] text-muted">Waiting for {name} to check too…</p>
            ) : (
              <div className="mt-4 flex justify-end gap-2">
                {later}
                <button type="button" onClick={() => onMatch(false)} className={TEXT_BUTTON}>
                  They don’t
                </button>
                <button type="button" onClick={() => onMatch(true)} className={FILLED_BUTTON}>
                  They match
                </button>
              </div>
            )}
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (code.length === 6) onDigits(code);
              setCode("");
            }}
          >
            <label htmlFor={`code-${pairing.requestId}`} className="mt-1 block text-[14px] text-muted">
              Type the 6 digits shown on {name}
            </label>
            <CodeCells id={`code-${pairing.requestId}`} code={code} onChange={setCode} />
            {triesLeft !== undefined && (
              <p role="alert" className="mt-1.5 text-[13.5px]">
                {triesLeftText(triesLeft)}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              {later}
              <button type="submit" disabled={code.length !== 6} className={FILLED_BUTTON}>
                Pair
              </button>
            </div>
          </form>
        )}
      </div>
    </Sheet>
  );
}

/** The code as six cells, like a one-time code: typing moves on, Backspace moves back, a pasted code fills them all. */
function CodeCells({ id, code, onChange }: { id: string; code: string; onChange: (code: string) => void }) {
  const cells = useRef<(HTMLInputElement | null)[]>([]);
  // The code as it is about to be, so a cell focused before the next render knows what's filled.
  const latest = useRef(code);
  useEffect(() => {
    latest.current = code;
  }, [code]);
  const change = (next: string) => {
    latest.current = next;
    onChange(next);
  };
  const go = (i: number) => {
    const cell = cells.current[Math.max(0, Math.min(i, 5))];
    cell?.focus();
    cell?.select();
  };
  const put = (i: number, typed: string) => {
    const next = fillCode(code, i, typed);
    change(next.code);
    go(next.focus);
  };
  return (
    <div className="mt-3 flex items-center justify-center gap-2">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <input
          key={i}
          ref={(el) => {
            cells.current[i] = el;
          }}
          id={i === 0 ? id : undefined}
          autoFocus={i === 0}
          aria-label={i === 0 ? undefined : `Digit ${i + 1} of 6`}
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          value={code[i] ?? ""}
          // Cells fill in order: an empty one further on sends you to the first empty one.
          onFocus={(e) => (i > latest.current.length ? go(latest.current.length) : e.target.select())}
          onKeyDown={(e) => {
            if (/^[0-9]$/.test(e.key)) {
              e.preventDefault();
              put(i, e.key);
            } else if (e.key === "Backspace") {
              e.preventDefault();
              const at = code[i] ? i : i - 1;
              if (at < 0) return;
              change(code.slice(0, at) + code.slice(at + 1));
              go(at);
            } else if (e.key === "ArrowLeft") go(i - 1);
            else if (e.key === "ArrowRight") go(i + 1);
          }}
          onPaste={(e) => {
            e.preventDefault();
            put(i, e.clipboardData.getData("text"));
          }}
          // What the keys above don't see: a phone keyboard, or the code filled in by the system.
          onChange={(e) => put(i, code[i] && e.target.value.length > 1 ? e.target.value.replace(code[i]!, "") : e.target.value)}
          className={`h-14 w-11 rounded-xl bg-field text-center font-mono text-[24px] text-foreground caret-accent outline-none transition-colors focus:bg-hover ${i === 3 ? "ml-3" : ""}`}
        />
      ))}
    </div>
  );
}

/**
 * A paired device asks for this laptop's copy of the chat: a banner floating under that chat's header, as the Android
 * app shows it. Nothing is sent until Allow.
 */
export function HistoryBanner({
  name,
  total,
  bytes,
  onAnswer,
}: {
  name: string;
  total: number;
  bytes: number;
  onAnswer: (allowed: boolean) => void;
}) {
  return (
    <section
      aria-label={`${name} asks for your chat history`}
      className="page-in absolute inset-x-3 top-2 z-20 mx-auto flex max-w-xl flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl bg-panel/95 py-2.5 pl-4 pr-2 backdrop-blur"
    >
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-[14px] font-medium leading-5">{name} asks for your chat history</p>
        <p className="text-[12.5px] leading-[18px] text-muted">
          {total.toLocaleString()} {total === 1 ? "message" : "messages"}
          {bytes > 0 && `, ${formatBytes(bytes)} of files`}. Only this one chat is sent.
        </p>
      </div>
      <div className="ml-auto flex shrink-0 gap-1">
        <button type="button" onClick={() => onAnswer(false)} className={TEXT_BUTTON}>
          Decline
        </button>
        <button type="button" onClick={() => onAnswer(true)} className={FILLED_BUTTON}>
          Allow
        </button>
      </div>
    </section>
  );
}
