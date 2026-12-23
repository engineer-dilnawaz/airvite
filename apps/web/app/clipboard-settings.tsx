"use client";

import { useState, type ReactNode } from "react";
import type { AutoShareRules, ClipboardSettings, CopiedHistory } from "./host-update";
import { BackIcon, ChevronIcon, CloseIcon, FILLED_BUTTON, Sheet, TEXT_BUTTON } from "./ui";

type Bridge = NonNullable<NonNullable<Window["landrop"]>["clipboard"]>;

/** Each "share automatically" choice in plain words, with an example; the host app holds the pattern behind it. */
const RULES: { id: Exclude<keyof AutoShareRules, "words">; label: string; example: string }[] = [
  { id: "links", label: "Web links", example: "https://example.com" },
  { id: "emails", label: "Email addresses", example: "name@example.com" },
  { id: "phones", label: "Phone numbers", example: "+92 300 1234567" },
  { id: "colors", label: "Colour codes", example: "#3BB87F" },
];

const DAYS: [ClipboardSettings["keepDays"], string][] = [
  [7, "7 days"],
  [15, "15 days"],
  [30, "30 days"],
];
const COUNTS: [ClipboardSettings["keepItems"], string][] = [
  [200, "200"],
  [500, "500"],
  [1000, "1,000"],
];
/** Phrases shown on the main page; the rest are a tap away. */
const WORDS_SHOWN = 5;

type Page = "main" | "words" | "confirm";

/**
 * The clipboard's own settings, from the cog in its header. Sections fold, one open at a time, so everything fits
 * without scrolling. Phrases and clearing open their own page in the same sheet. Changes apply at once.
 */
export function ClipboardSettingsSheet({ history, bridge, onClose }: { history: CopiedHistory; bridge: Bridge; onClose: () => void }) {
  const [page, setPage] = useState<Page>("main");
  const [open, setOpen] = useState<"keep" | "share" | undefined>();
  const settings = history.settings;
  const rules = settings.autoShare;
  const set = (change: Partial<Omit<ClipboardSettings, "autoShare">>) => void bridge.configure(change);
  const setWords = (words: string[]) => void bridge.configure({ autoShare: { ...rules, words } });
  const toggle = (section: "keep" | "share") => setOpen(open === section ? undefined : section);

  if (page === "confirm")
    return (
      <Sheet label="Clear clipboard history" onClose={() => setPage("main")}>
        <div className="px-6 pb-2 pt-2">
          <h2 className="text-[17px] font-medium">Clear all {history.items.length.toLocaleString()} entries?</h2>
          <p className="mt-1 text-[14px] text-muted">
            Everything copied on this computer is removed from the history. What you already shared stays shared. This can&apos;t be undone.
          </p>
        </div>
        <div className="flex justify-end gap-2 px-4 pt-2">
          <button onClick={() => setPage("main")} className={TEXT_BUTTON} autoFocus>
            Cancel
          </button>
          <button
            onClick={() => {
              void bridge.clear();
              onClose();
            }}
            className={`${FILLED_BUTTON} !bg-danger !text-panel`}
          >
            Clear history
          </button>
        </div>
      </Sheet>
    );

  if (page === "words")
    return (
      <Sheet labelledBy="clipboard-words-title" onClose={() => setPage("main")}>
        <div className="flex items-center gap-1 px-3 pb-1 pt-2">
          <button onClick={() => setPage("main")} aria-label="Back" className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-hover">
            <BackIcon size={20} />
          </button>
          <h2 id="clipboard-words-title" className="flex-1 text-[18px] font-semibold tracking-tight">
            Text with these words
          </h2>
          <span className="pr-3 text-[13px] tabular-nums text-muted">{rules.words.length}</span>
        </div>
        <div className="px-6">
          <AddWord words={rules.words} onChange={setWords} />
          <WordChips words={rules.words} onChange={setWords} />
        </div>
      </Sheet>
    );

  const sharing = [...RULES.filter((r) => rules[r.id]).map((r) => r.label), ...(rules.words.length ? [`${rules.words.length.toLocaleString()} ${rules.words.length === 1 ? "phrase" : "phrases"}`] : [])];
  return (
    <Sheet labelledBy="clipboard-settings-title" onClose={onClose}>
      <div className="flex items-center px-6 pb-1 pt-2">
        <h2 id="clipboard-settings-title" className="flex-1 text-[18px] font-semibold tracking-tight">
          Clipboard settings
        </h2>
        <button onClick={onClose} aria-label="Close" className="-mr-2 flex size-9 items-center justify-center rounded-full text-muted hover:bg-hover">
          <CloseIcon size={20} />
        </button>
      </div>

      <div className="px-6">
        <Switch label="Keep a history" hint="Text copied here. Passwords are skipped." checked={settings.on} onChange={(on) => set({ on })} />

        <Fold
          title="How much to keep"
          summary={settings.keepBy === "days" ? `Last ${settings.keepDays} days` : `Last ${settings.keepItems.toLocaleString()} entries`}
          open={open === "keep"}
          onToggle={() => toggle("keep")}
        >
          <Choice
            options={[
              ["days", "By days"],
              ["count", "By count"],
            ]}
            value={settings.keepBy}
            onChange={(keepBy) => set({ keepBy })}
          />
          <div className="mt-2">
            {settings.keepBy === "days" ? (
              <Choice options={DAYS} value={settings.keepDays} onChange={(keepDays) => set({ keepDays })} />
            ) : (
              <Choice options={COUNTS} value={settings.keepItems} onChange={(keepItems) => set({ keepItems })} />
            )}
          </div>
          <p className="mt-1.5 text-[12.5px] text-muted">
            {settings.keepBy === "days" ? "Entries older than this are removed." : "Older entries drop off first."}
          </p>
        </Fold>

        <Fold title="Share automatically" summary={sharing.length ? sharing.join(", ") : "Off"} open={open === "share"} onToggle={() => toggle("share")}>
          <p className="text-[13px] leading-[18px] text-muted">Goes to every device as soon as it&apos;s copied. Only whole copies count, not text that mentions one.</p>
          {/* Two by two, so the open section still fits without scrolling. A tick shows which are on. */}
          <div className="mt-3 grid grid-cols-2 gap-2">
            {RULES.map((rule) => {
              const on = rules[rule.id];
              return (
                <button
                  key={rule.id}
                  aria-pressed={on}
                  onClick={() => void bridge.configure({ autoShare: { ...rules, [rule.id]: !on } })}
                  className={`flex min-w-0 items-start gap-2 rounded-xl px-3 py-2.5 text-left transition-colors active:scale-[0.98] ${
                    on ? "bg-chip-on text-chip-on-ink hover:brightness-95 dark:hover:brightness-110" : "bg-panel hover:bg-[color-mix(in_srgb,var(--chip-on)_55%,var(--panel))]"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm transition-colors ${on ? "bg-accent-fill text-white" : "bg-hover"}`}
                  >
                    {on && (
                      <svg viewBox="0 0 12 12" className="size-3">
                        <path d="m2.5 6.2 2.2 2.2 4.8-4.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium leading-5">{rule.label}</span>
                    <span className={`block truncate text-[12px] ${on ? "" : "text-muted"}`}>{rule.example}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-4">
            <p className="text-[15px]">Text with these words</p>
            <p className="text-[13px] text-muted">Whole words, any case. “invoice” matches “Invoice #42”.</p>
            <WordChips
              words={rules.words.slice(0, WORDS_SHOWN)}
              all={rules.words}
              onChange={setWords}
              more={
                (
                  <li>
                    <button
                      onClick={() => setPage("words")}
                      className="flex h-8 items-center rounded-lg bg-panel px-2.5 text-[13px] font-medium text-chip-on-ink transition-colors hover:bg-[color-mix(in_srgb,var(--chip-on)_55%,var(--panel))]"
                    >
                      {rules.words.length > WORDS_SHOWN ? `+${(rules.words.length - WORDS_SHOWN).toLocaleString()} more` : "+ Add"}
                    </button>
                  </li>
                )
              }
            />
          </div>
        </Fold>

        <button
          onClick={() => setPage("confirm")}
          disabled={!history.items.length}
          className="mt-5 w-full rounded-xl bg-danger/10 py-3 text-[15px] font-medium text-danger transition-colors hover:bg-danger/15 disabled:opacity-40"
        >
          Clear history
        </button>
      </div>
    </Sheet>
  );
}

/** A section that folds: its title and a one-line summary of the current choice, the controls when open. */
function Fold({ title, summary, open, onToggle, children }: { title: string; summary: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section className="mt-3 rounded-2xl bg-field">
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium">{title}</span>
          <span className="block truncate text-[13px] text-muted">{summary}</span>
        </span>
        <span aria-hidden className={`text-muted transition-transform duration-200 ${open ? "rotate-180" : ""}`}>
          <ChevronIcon size={18} />
        </span>
      </button>
      {open && <div className="page-in px-4 pb-4">{children}</div>}
    </section>
  );
}

/** A row of options, one picked. */
function Choice<T extends string | number>({ options, value, onChange }: { options: [T, string][]; value: T; onChange: (value: T) => void }) {
  return (
    <div className="flex gap-1 rounded-xl bg-panel p-1" role="radiogroup">
      {options.map(([option, label]) => (
        <button
          key={option}
          role="radio"
          aria-checked={value === option}
          onClick={() => onChange(option)}
          className={`h-9 flex-1 rounded-lg text-[14px] font-medium transition-colors active:scale-[0.97] ${
            value === option ? "bg-accent-fill text-white" : "text-muted hover:text-foreground"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Switch({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="relative mt-3 flex cursor-pointer items-center justify-between gap-4 py-1 text-[15px]">
      <span className="min-w-0">
        {label}
        {hint && <span className="block text-[13px] text-muted">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden
        className="relative h-6 w-10 shrink-0 rounded-full bg-hover transition-colors peer-checked:bg-accent after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
      />
    </label>
  );
}

/** Phrases as removable chips. `all` is the full list when only some are shown, so removing keeps the rest. */
function WordChips({ words, all = words, onChange, more }: { words: string[]; all?: string[]; onChange: (words: string[]) => void; more?: ReactNode }) {
  if (!words.length && !more) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5">
      {words.map((word) => (
        <li key={word} className="flex h-8 max-w-full items-center gap-1 rounded-lg bg-chip-on pl-2.5 pr-1 text-[13px] font-medium text-chip-on-ink">
          <span className="truncate">{word}</span>
          <button
            onClick={() => onChange(all.filter((w) => w !== word))}
            aria-label={`Remove ${word}`}
            className="flex size-6 shrink-0 items-center justify-center rounded-md hover:bg-black/10"
          >
            <CloseIcon size={14} />
          </button>
        </li>
      ))}
      {more}
    </ul>
  );
}

/** Type a word or phrase and add it; duplicates (any case) are ignored. */
function AddWord({ words, onChange }: { words: string[]; onChange: (words: string[]) => void }) {
  const [draft, setDraft] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const word = draft.trim();
        if (word && !words.some((w) => w.toLowerCase() === word.toLowerCase())) onChange([...words, word]);
        setDraft("");
      }}
      className="mt-2 flex h-10 items-center gap-2 rounded-xl bg-field pl-3 pr-1"
    >
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={40}
        placeholder="Add a word or phrase"
        aria-label="Add a word or phrase"
        className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted select-text [-webkit-user-select:text]"
      />
      <button type="submit" disabled={!draft.trim()} className={`${TEXT_BUTTON} !px-3 !py-1.5`}>
        Add
      </button>
    </form>
  );
}
