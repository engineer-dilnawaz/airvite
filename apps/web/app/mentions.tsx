"use client";

import { createContext, type ReactNode } from "react";
import { findMentions, type Mentionable } from "@landrop/protocol/mentions";
import { Avatar, FILLED_BUTTON, PeopleIcon, SHEET_ITEM, Sheet, WifiIcon } from "./ui";

/**
 * @mentions in a group or the Wi-Fi Lounge: who can be mentioned in the open chat, your own name (its mentions stand
 * out), and what a tap on one does. Set by a group's or the Lounge's chat; absent elsewhere, where "@" is just a character.
 */
export interface MentionsHere {
  people: Mentionable[];
  selfName: string;
  /** A tap on a mention; with two or more people of that name, it asks which one first. */
  onTap: (who: Mentionable) => void;
}

export const Mentions = createContext<MentionsHere | undefined>(undefined);

/** Who an "@" being typed could be: names containing it, those starting with it first. */
export function mentionMatches(people: readonly Mentionable[], typed: string | undefined): Mentionable[] {
  if (typed === undefined) return [];
  const q = typed.toLowerCase();
  // Just picked, with its space after: done, even if a longer name starts the same way.
  if (q.endsWith(" ") && people.some((p) => p.name.toLowerCase() === q.trimEnd())) return [];
  return people
    .filter((p) => p.name.toLowerCase().includes(q))
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)));
}

/**
 * Floating over the messages just above the message box while an "@" is typed, like WhatsApp's: who it could be, to
 * tap in. It takes no room of its own, so nothing moves. Two with the same name are told apart by their pictures.
 */
export function MentionSuggestions({ matches, onPick }: { matches: Mentionable[]; onPick: (who: Mentionable) => void }) {
  if (!matches.length) return null;
  return (
    // About four and a half rows, then it scrolls.
    <ul
      role="listbox"
      aria-label="Mention someone"
      className="message-in absolute inset-x-0 bottom-full mx-14 mb-1.5 max-h-56 overflow-y-auto overscroll-contain rounded-2xl bg-panel py-1 md:mx-16 dark:bg-field"
    >
      {matches.map((who) => (
        <li key={who.id} role="option" aria-selected={false}>
          <button
            // Keeps the cursor in the message box.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(who)}
            className="flex w-full items-center gap-3 px-3.5 py-2 text-left text-[15px] transition-colors hover:bg-hover active:bg-hover"
          >
            <Avatar name={who.name} seed={who.id} />
            <span className="truncate">{who.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The message box's words drawn behind it, a whole "@Name" of someone in the chat in the mention colour, as in WhatsApp.
 * The box's own text goes clear over it (see `ChatView`), so this must wrap exactly as it does: same font, padding and
 * width, and scrolled with it. Not bold, which would make it wider than the words in the box. Undefined when there's no
 * mention to colour, and the box shows its own text.
 */
export function composerMentions(text: string, mentions: MentionsHere | undefined): ReactNode[] | undefined {
  const found = mentions ? findMentions(text, mentions.people, mentions.selfName).filter((f) => f.who) : [];
  if (!found.length) return undefined;
  const out: ReactNode[] = [];
  let from = 0;
  for (const f of found) {
    out.push(text.slice(from, f.start));
    out.push(
      <span key={f.start} className="text-mention">
        {text.slice(f.start, f.end)}
      </span>,
    );
    from = f.end;
  }
  // A last empty line still takes its height, as in the box.
  out.push(text.slice(from) + "\u200b");
  return out;
}

/** Two or more in the chat with the name that was tapped: which one, by their picture. */
export function MentionChooser({ people, onPick, onClose }: { people: Mentionable[]; onPick: (who: Mentionable) => void; onClose: () => void }) {
  return (
    <Sheet label={`Which ${people[0]?.name ?? ""}?`} onClose={onClose}>
      <h2 className="truncate px-6 pb-1 pt-3 text-[13px] font-semibold uppercase tracking-wide text-muted">Which one?</h2>
      {people.map((who) => (
        <button key={who.id} onClick={() => onPick(who)} className={SHEET_ITEM}>
          <Avatar name={who.name} seed={who.id} />
          <span className="truncate">{who.name}</span>
        </button>
      ))}
    </Sheet>
  );
}

/**
 * Someone mentioned whom you don't have a chat with: who they are, Connect while they're on this Wi-Fi, and the groups
 * you're both in (the Wi-Fi Lounge among them once they've spoken there), each a tap away.
 */
export function PersonSheet({
  who,
  here,
  common,
  onOpen,
  onConnect,
  onClose,
}: {
  who: Mentionable;
  here: boolean;
  common: { id: string; name: string; lounge?: true }[];
  onOpen: (chatId: string) => void;
  /** Absent when there's no way to reach them from here. */
  onConnect?: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet label={who.name} onClose={onClose}>
      <div className="flex flex-col items-center px-6 pt-3 text-center">
        <Avatar name={who.name} seed={who.id} size="profile" />
        <h2 className="mt-3 max-w-full truncate text-[20px] font-medium">{who.name}</h2>
        <p className="text-[13.5px] text-muted">{here ? "On this Wi-Fi now" : "Not on this Wi-Fi now"}</p>
      </div>
      {common.length > 0 && (
        <>
          <h3 className="px-6 pb-1 pt-5 text-[12px] font-semibold uppercase tracking-wide text-muted">Groups in common</h3>
          {common.map((c) => (
            <button key={c.id} onClick={() => onOpen(c.id)} className={SHEET_ITEM}>
              {c.lounge ? <WifiIcon /> : <PeopleIcon />}
              <span className="truncate">{c.name}</span>
            </button>
          ))}
        </>
      )}
      <div className="px-6 pt-4">
        {here && onConnect ? (
          <button onClick={onConnect} className={`${FILLED_BUTTON} w-full`} autoFocus>
            Connect
          </button>
        ) : (
          !here && <p className="text-[13px] text-muted">You can connect once they’re on the same Wi-Fi as you.</p>
        )}
      </div>
    </Sheet>
  );
}
