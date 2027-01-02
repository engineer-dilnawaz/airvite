"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { ArrowDown2, TickCircle, type Icon } from "iconsax-react";

export type Option<T extends string = string> = [value: T, label: string, Icon?: Icon];

/** A few choices side by side, one always picked: the thumb slides to it. Radio buttons underneath, so arrow keys work. */
export function Segments<T extends string>({ name, label, options, value, onChange }: { name: string; label: string; options: Option<T>[]; value: T; onChange: (value: T) => void }) {
  const at = options.findIndex(([v]) => v === value);
  return (
    <div className="seg sq" data-many={options.length > 3 || undefined} role="radiogroup" aria-label={label} style={{ "--n": options.length, "--at": at } as CSSProperties}>
      <i className="sq" />
      {options.map(([v, text, I]) => (
        <label key={v}>
          <input type="radio" name={name} value={v} checked={v === value} onChange={() => onChange(v)} />
          <span>{I && <I size={22} color="currentColor" variant={v === value ? "Bold" : "Linear"} aria-hidden="true" />}{text}</span>
        </label>
      ))}
    </div>
  );
}

/** A question that drops open into its answers, over what's below it. One answer closes it; with `many` it stays open. Picking an answer again clears it. */
export function Picker({ name, label, hint, options, many }: { name: string; label: string; hint: string; options: Option[]; many?: boolean }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener("pointerdown", away);
    addEventListener("focusin", away);
    // Once it has grown, all its answers are brought into view.
    const grown = setTimeout(() => box.current?.firstElementChild?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 430);
    return () => {
      clearTimeout(grown);
      removeEventListener("pointerdown", away);
      removeEventListener("focusin", away);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    top.current?.focus({ preventScroll: true });
  };
  const chosen = options.filter(([v]) => picked.includes(v));
  const First = chosen[0]?.[2] ?? options[0][2];

  return (
    <div className="unfold" ref={box} data-open={open || undefined} data-picked={chosen.length > 0 || undefined}
      onKeyDown={(e) => {
        if (!open || !(e.key === "Escape" || (e.key === "Enter" && e.target !== top.current))) return;
        e.preventDefault(); // Enter in an answer would send the form
        close();
      }}>
      <div className="drop-box sq">
        <button ref={top} type="button" className="drop-top" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <span className="orb">{First && <First size={22} color="currentColor" variant={chosen.length ? "Bold" : "Linear"} aria-hidden="true" />}</span>
          <span className="drop-words"><b>{label}</b><small>{chosen.map(([, text]) => text).join(", ") || hint}</small></span>
          <ArrowDown2 className="chev" size={20} color="currentColor" aria-hidden="true" />
        </button>
        <div className="drop-in" id={id} role={many ? "group" : "radiogroup"} aria-label={label}><div>
          {options.map(([v, text, I]) => {
            const on = picked.includes(v);
            return (
              // A press closes a single choice; moving through it with the arrow keys doesn't (their clicks count 0).
              <label key={v} className="sq" onClick={(e) => { if (!many && e.detail > 0) setTimeout(close, 140); }}>
                <input type={many ? "checkbox" : "radio"} name={name} value={v} checked={on}
                  onChange={() => setPicked(many ? (on ? picked.filter((p) => p !== v) : [...picked, v]) : [v])}
                  onClick={() => { if (!many && on) setPicked([]); }} />
                <span className="orb">{I && <I size={20} color="currentColor" variant={on ? "Bold" : "Linear"} aria-hidden="true" />}</span>
                <span>{text}</span>
                <TickCircle className="tick" size={22} color="currentColor" variant="Bold" aria-hidden="true" />
              </label>
            );
          })}
        </div></div>
      </div>
    </div>
  );
}
