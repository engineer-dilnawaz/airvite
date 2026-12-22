"use client";

import { useState, type ReactNode } from "react";
import { ChevronIcon, Sheet, TickIcon } from "./ui";

// The phones' Settings pieces (SettingsKit.kt, SettingsLook.kt), by their own numbers, for the pages built like them.

/** The phones' Card: a rounded panel 16 in from the sides. */
export const CARD = "mx-4 my-1.5 overflow-hidden sq-22 bg-bar";

/** An empty track or circle: the field colour, a shade darker while its row is under the pointer, whose hover is that colour. */
export const TRACK = "bg-field transition-colors group-hover:bg-panel";

/** The phones' GroupLabel: small capitals over a card. */
export function GroupLabel({ children }: { children: ReactNode }) {
  return <h3 className="px-6 pb-2 pt-5 text-[11px] font-semibold uppercase tracking-[0.8px] text-muted">{children}</h3>;
}

/** The phones' InfoDivider, between rows in a card. */
export function Divider() {
  return <div aria-hidden className="ml-[18px] h-[0.5px] bg-muted/20" />;
}

/** The phones' TileIcon: the icon in its colour on a soft wash of it, lighter in dark mode. */
export function TileIcon({ icon, tint, size = 44 }: { icon: ReactNode; tint: string; size?: number }) {
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center text-(--tile) dark:text-[color-mix(in_srgb,var(--tile)_65%,white)] ${size === 44 ? "sq-14" : "sq-13"}`}
      style={{ width: size, height: size, "--tile": tint, background: "color-mix(in srgb, currentColor 14%, transparent)" } as React.CSSProperties}
    >
      {icon}
    </span>
  );
}

/**
 * The phones' Material switch: a 52 by 32 track, its thumb 16 off and 24 on. `checked` drives it; the row around it
 * does the toggling, so it's only a picture of the state.
 */
export function Toggle({ checked }: { checked: boolean }) {
  return (
    <span aria-hidden className={`relative block h-8 w-[52px] shrink-0 pill transition-colors duration-200 ${checked ? "bg-accent" : "bg-muted/35"}`}>
      <span
        className={`absolute top-1/2 -translate-y-1/2 pill bg-white transition-all duration-200 ${checked ? "left-[24px] size-6" : "left-2 size-4"}`}
      />
    </span>
  );
}

/** The phones' SwitchCard: a setting of its own, in a card: its icon, name and switch, and a few words under them. */
export function SwitchCard({ icon, tint, title, hint, checked, onChange }: { icon: ReactNode; tint: string; title: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <button role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={`${CARD} block w-[calc(100%-2rem)] p-4 text-left transition-colors hover:bg-hover`}>
      <span className="flex items-center">
        <TileIcon icon={icon} tint={tint} />
        <span className="ml-3.5 min-w-0 flex-1 text-[16px] font-semibold">{title}</span>
        <Toggle checked={checked} />
      </span>
      <span className="mt-2.5 block text-[13px] leading-[19px] text-muted">{hint}</span>
    </button>
  );
}

/** The phones' SwitchRow, as a row in a card: its name and a few words, the switch at the end. Disabled, its name goes muted. */
export function CardSwitchRow({ title, hint, checked, disabled, onChange }: { title: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center px-5 py-3 text-left transition-colors enabled:hover:bg-hover"
    >
      <span className="min-w-0 flex-1">
        <span className={`block text-[16px] ${disabled ? "text-muted" : ""}`}>{title}</span>
        {hint && <span className="block text-[13px] text-muted">{hint}</span>}
      </span>
      <span className={`ml-4 ${disabled ? "opacity-40" : ""}`}>
        <Toggle checked={checked} />
      </span>
    </button>
  );
}

/** One choice in a ChoiceRow's sheet: what it's called, and a few words under it. */
export type Choice<T extends string> = [id: T, label: string, detail?: string];

/**
 * The phones' ChoiceRow: a setting with a few answers. The row shows the one picked in a pill; clicking it opens a sheet
 * of them. `below` goes under the row, inside it, so all of it lights up under the pointer.
 */
export function ChoiceRow<T extends string>({
  icon,
  tint,
  title,
  hint,
  choices,
  value,
  onChange,
  below,
}: {
  icon: ReactNode;
  tint: string;
  title: string;
  hint?: string;
  choices: Choice<T>[];
  value: T;
  onChange: (value: T) => void;
  below?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const picked = choices.find(([id]) => id === value);
  return (
    <>
      <button onClick={() => setOpen(true)} className="group block w-full text-left transition-colors hover:bg-hover">
        <span className="flex items-center px-[18px] py-3.5">
          <TileIcon icon={icon} tint={tint} size={40} />
          <span className="ml-3.5 min-w-0 flex-1">
            <span className="block text-[16px] font-semibold">{title}</span>
            {hint && <span className="mt-0.5 block text-[13px] leading-[17px] text-muted">{hint}</span>}
          </span>
          {picked && <span className="ml-2.5 shrink-0 pill bg-chip-on px-3 py-1.5 text-[13px] font-bold text-chip-on-ink">{picked[1]}</span>}
          <span className="ml-1 shrink-0 -rotate-90 text-muted">
            <ChevronIcon size={18} />
          </span>
        </span>
        {below}
      </button>
      {open && (
        <Sheet label={title} onClose={() => setOpen(false)}>
          <div className="px-6 pb-2 pt-2">
            <h2 className="text-[17px] font-medium">{title}</h2>
            {hint && <p className="mt-1 text-[14px] text-muted">{hint}</p>}
          </div>
          <div className="flex flex-col gap-1 px-3 pb-2">
            {choices.map(([id, label, detail]) => {
              const on = id === value;
              return (
                <button
                  key={id}
                  onClick={() => {
                    setOpen(false);
                    if (!on) onChange(id);
                  }}
                  className={`group flex w-full items-center sq-18 px-4 py-3.5 text-left transition-colors ${on ? "bg-chip-on" : "hover:bg-hover"}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[16px] ${on ? "font-bold text-chip-on-ink" : "font-medium"}`}>{label}</span>
                    {detail && <span className={`mt-0.5 block text-[13px] ${on ? "text-chip-on-ink/80" : "text-muted"}`}>{detail}</span>}
                  </span>
                  <span className={`flex size-6 shrink-0 items-center justify-center rounded-full ${on ? "bg-accent-fill text-white" : TRACK}`}>{on && <TickIcon />}</span>
                </button>
              );
            })}
          </div>
        </Sheet>
      )}
    </>
  );
}
