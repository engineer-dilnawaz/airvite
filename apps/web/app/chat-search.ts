import { SEARCH_CAP, type Message, type SearchHit } from "@landrop/protocol";

/**
 * Search in a chat, in the whole of it on the host, as the Android app searches its database: how many match (counted up
 * to SEARCH_CAP, "999+" past it), the newest first, then each step asks for the next older or newer from the one shown.
 * A chat the window shows as one may be several on the host (a person's devices): each is asked and the answers woven,
 * in time order, then by the chat's place among them, then by row.
 */

/** A match: its message, where it sits in its chat, and which of the open chat's chats it's in. */
export interface Found extends SearchHit {
  chat: number;
}

export interface ChatSearcher {
  /** How many match in each of the chats, each up to SEARCH_CAP. */
  count(q: string): Promise<number[]>;
  /** The next match older (or newer) than `from`, or the newest; `counts` from count(), for how each is read. */
  step(q: string, counts: number[], from: Found | undefined, older: boolean): Promise<Found | undefined>;
}

/** How many match across the chats, as shown: no more than SEARCH_CAP. */
export const totalOf = (counts: number[]) => Math.min(SEARCH_CAP, counts.reduce((a, b) => a + b, 0));

/** "3 of 120", or past the cap "3 of 999+", as the Android app's search bar says it. */
export const matchLabel = (match: number, count: number) =>
  `${(match + 1).toLocaleString()} of ${count >= SEARCH_CAP ? `${(SEARCH_CAP - 1).toLocaleString()}+` : count.toLocaleString()}`;

/** Asking the host, one chat at a time. */
export interface SearchAsk {
  count(chatId: string, q: string): Promise<number>;
  /** The next match from `from` (at, row) in one chat, or its newest without; `dense`: SEARCH_CAP or more match there. */
  step(chatId: string, q: string, from: { at: number; row: number } | undefined, older: boolean, dense: boolean): Promise<SearchHit | null>;
}

/** Past any row, or before every one: another chat's matches in the same millisecond, ordered by the chat's place. */
const AFTER_ALL = Number.MAX_SAFE_INTEGER;
const BEFORE_ALL = 0;

/** Whether `a` comes after `b` in the chat as shown: by time, then chat, then row. */
const later = (a: Found, b: Found) => a.at - b.at || a.chat - b.chat || a.row - b.row;

export function searchAcross(chatIds: string[], ask: SearchAsk): ChatSearcher {
  return {
    count: (q) => Promise.all(chatIds.map((id) => ask.count(id, q))),
    async step(q, counts, from, older) {
      const found = await Promise.all(
        chatIds.map(async (id, chat) => {
          if (!counts[chat]) return undefined;
          // From the same time in another chat: those placed after it come first going older, and the other way newer.
          const at = from && { at: from.at, row: chat === from.chat ? from.row : chat < from.chat ? AFTER_ALL : BEFORE_ALL };
          const hit = await ask.step(id, q, at, older, counts[chat]! >= SEARCH_CAP);
          return hit ? { ...hit, chat } : undefined;
        }),
      );
      let best: Found | undefined;
      for (const f of found) if (f && (!best || (older ? later(f, best) > 0 : later(f, best) < 0))) best = f;
      return best;
    },
  };
}

/** Whether a message's words or file name hold `q` (lowercase), as search finds them in what's loaded. */
const holds = (m: Message, q: string) => (m.text ?? "").toLowerCase().includes(q) || (m.attachment?.name ?? "").toLowerCase().includes(q);

/**
 * Search in what's loaded, for a chat that's all here (a guest's page, another Wi-Fi's Lounge): the same steps over the
 * messages in memory, each match's place its index among them.
 */
export function searchLoaded(messages: readonly Message[]): ChatSearcher {
  const matches = (q: string) => {
    const needle = q.trim().toLowerCase();
    return messages.flatMap((m, i) => (holds(m, needle) ? [{ id: m.id, at: m.createdAt, row: i, chat: 0 }] : []));
  };
  return {
    count: async (q) => [matches(q).length],
    async step(q, _counts, from, older) {
      const all = matches(q);
      if (!from) return all.at(-1);
      const i = all.findIndex((f) => f.id === from.id);
      if (i < 0) return undefined;
      return all[older ? i - 1 : i + 1];
    },
  };
}
