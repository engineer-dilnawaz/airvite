/**
 * @mentions in a group or the Wi-Fi Lounge. A mention travels as plain "@Name" in the words, so older apps just show
 * it; a device knows it as one by the names of the people in that chat. The same rules as the Android app's.
 */
export interface Mentionable {
  id: string;
  name: string;
}

/** One mention in some words: where it sits (the "@" included, `end` exclusive) and who. `self` is your own name. */
export interface FoundMention {
  start: number;
  end: number;
  who?: Mentionable;
  self: boolean;
}

const isSpace = (c: string) => /\s/.test(c);
const isWordChar = (c: string) => /[\p{L}\p{N}]/u.test(c);

/** Whether two names are the same name, as a mention reads them: the case and the spaces around don't count. */
export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The mentions in `text`: "@" at the start or after a space, then a known name in full, ending the word. Longer names
 * are matched first, so "@Sam Lee" isn't read as "@Sam"; a name cut short ("@Sam Le") is no mention, just words. With
 * two people of the same name, `who` is the first; a tap then asks which one (see `sameName`).
 */
export function findMentions(text: string, people: readonly Mentionable[], selfName: string): FoundMention[] {
  if (!text.includes("@")) return [];
  const names = [...people.map((p) => ({ name: p.name, who: p as Mentionable | undefined })), { name: selfName, who: undefined }]
    .filter((n) => n.name.trim() && !n.name.startsWith(" "))
    .sort((a, b) => b.name.length - a.name.length);
  const found: FoundMention[] = [];
  let i = text.indexOf("@");
  while (i >= 0) {
    const starts = i === 0 || isSpace(text[i - 1]);
    const hit = starts
      ? names.find(({ name }) => {
          const after = i + 1 + name.length;
          return after <= text.length && text.slice(i + 1, after).toLowerCase() === name.toLowerCase() && (after === text.length || !isWordChar(text[after]));
        })
      : undefined;
    if (hit) {
      const end = i + 1 + hit.name.length;
      found.push({ start: i, end, ...(hit.who && { who: hit.who }), self: !hit.who });
      i = text.indexOf("@", end);
    } else i = text.indexOf("@", i + 1);
  }
  return found;
}

/** Whether these words mention you by your name, so a notification can say so. */
export function mentionsMe(text: string | undefined, selfName: string): boolean {
  return !!text?.trim() && findMentions(text, [], selfName).some((f) => f.self);
}

/** The name being typed after "@" right before the cursor, or undefined: "@" at the start or after a space, one line, short. */
export function mentionTyped(text: string, cursor: number): string | undefined {
  if (cursor < 1 || cursor > text.length) return undefined;
  const at = text.lastIndexOf("@", cursor - 1);
  if (at < 0 || (at > 0 && !isSpace(text[at - 1]))) return undefined;
  const typed = text.slice(at + 1, cursor);
  return typed.length <= 30 && !typed.includes("\n") && !typed.includes("@") && !typed.startsWith(" ") ? typed : undefined;
}
