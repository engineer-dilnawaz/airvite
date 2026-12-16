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

/**
 * A name as it's put in a mention: just the name, or, when someone else in the chat has the same one, the name and the
 * start of their device id, "Sam (3f2a)", so the mention says which Sam. Still plain words, so older apps just show it.
 */
export function mentionLabel(who: Mentionable, people: readonly Mentionable[]): string {
  const same = (p: Mentionable) => p.id !== who.id && p.name.trim().toLowerCase() === who.name.trim().toLowerCase();
  return people.some(same) ? labelled(who.name, who.id) : who.name;
}

const labelled = (name: string, id: string) => `${name} (${id.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 4)})`;

/**
 * The mentions in `text`: "@" at the start or after a space, then a known name, ending the word. Longer names are
 * matched first, so "@Sam Lee" isn't read as "@Sam", and "@Sam (3f2a)" finds that Sam even when there are two.
 * With `selfId`, a mention of your name labelled that way is you too.
 */
export function findMentions(text: string, people: readonly Mentionable[], selfName: string, selfId?: string): FoundMention[] {
  if (!text.includes("@")) return [];
  const names = [
    ...people.flatMap((p) => [
      { name: p.name, who: p as Mentionable | undefined },
      { name: labelled(p.name, p.id), who: p as Mentionable | undefined },
    ]),
    { name: selfName, who: undefined },
    ...(selfId && selfName.trim() ? [{ name: labelled(selfName, selfId), who: undefined }] : []),
  ]
    .filter((n) => n.name.trim() && !n.name.startsWith(" "))
    .sort((a, b) => b.name.length - a.name.length);
  const found: FoundMention[] = [];
  let i = text.indexOf("@");
  while (i >= 0) {
    const starts = i === 0 || isSpace(text[i - 1]);
    const hit = starts
      ? names.find(({ name }) => {
          const after = i + 1 + name.length;
          return text.slice(i + 1, after).toLowerCase() === name.toLowerCase() && (after === text.length || !isWordChar(text[after]));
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
