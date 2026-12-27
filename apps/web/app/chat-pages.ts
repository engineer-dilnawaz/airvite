import { CHAT_FIRST, CHAT_HELD, MAX_UNREAD_COUNTED, type ChatPage, type Message } from "@landrop/protocol";

/**
 * A chat read a page at a time, as the Android app reads it (ChatPages.kt): each chat's newest CHAT_FIRST come with the
 * welcome, the open one reads more as it's scrolled, at most CHAT_HELD at once. `older`: there's more before what's
 * here; `newer`: what's here stops short of its newest (scrolled far back, the newest end was let go).
 */
export interface PageState {
  older: boolean;
  newer: boolean;
}
export type Pages = Record<string, PageState>;

/** What the welcome brought of each chat: a chat that came full may have more before. */
export function pagesOf(messages: readonly Message[]): Pages {
  const count = new Map<string, number>();
  for (const m of messages) count.set(m.chatId, (count.get(m.chatId) ?? 0) + 1);
  return Object.fromEntries([...count].map(([chatId, n]) => [chatId, { older: n >= CHAT_FIRST, newer: false }]));
}

/** The first and last loaded message of a chat, in one pass. */
function ends(messages: readonly Message[], chatId: string): { first?: Message; last?: Message } {
  let first: Message | undefined;
  let last: Message | undefined;
  for (const m of messages) {
    if (m.chatId !== chatId) continue;
    first ??= m;
    last = m;
  }
  return { first, last };
}

/**
 * Whether a message not loaded yet belongs among what's loaded of its chat: never before a page not read yet, nor past
 * the newest loaded when the newest end was let go. One that doesn't is read with its page instead.
 */
export function inWindow(messages: readonly Message[], pages: Pages, m: Message): boolean {
  const page = pages[m.chatId];
  if (!page || (!page.older && !page.newer)) return true;
  const { first, last } = ends(messages, m.chatId);
  if (!first || !last) return !page.newer;
  if (page.older && m.createdAt < first.createdAt) return false;
  return !(page.newer && m.createdAt > last.createdAt);
}

/** Two lists each in time order, woven into one in time order; `a` first among equal times. */
function weave(a: readonly Message[], b: readonly Message[]): Message[] {
  const out: Message[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (j >= b.length || (i < a.length && a[i]!.createdAt <= b[j]!.createdAt)) out.push(a[i++]!);
    else out.push(b[j++]!);
  }
  return out;
}

/**
 * A page read into a chat: `older` before what's loaded, `newer` after it, `replace` in place of all of it (its newest,
 * or around a message). Past CHAT_HELD the far end is let go, as Android's pager does.
 */
export function withPage(messages: readonly Message[], pages: Pages, chatId: string, page: ChatPage, how: "older" | "newer" | "replace"): { messages: Message[]; pages: Pages } {
  const others: Message[] = [];
  let here: Message[] = [];
  for (const m of messages) (m.chatId === chatId ? here : others).push(m);
  const had = new Set(here.map((m) => m.id));
  const fresh = page.messages.filter((m) => !had.has(m.id));
  const was = pages[chatId] ?? { older: false, newer: false };
  let state: PageState;
  if (how === "replace") {
    here = page.messages;
    state = { older: page.older, newer: page.newer };
  } else if (how === "older") {
    here = [...fresh, ...here];
    state = { older: page.older, newer: was.newer };
    if (here.length > CHAT_HELD) {
      here = here.slice(0, CHAT_HELD);
      state.newer = true;
    }
  } else {
    here = [...here, ...fresh];
    state = { older: was.older, newer: page.newer };
    if (here.length > CHAT_HELD) {
      here = here.slice(here.length - CHAT_HELD);
      state.older = true;
    }
  }
  return { messages: weave(others, here), pages: { ...pages, [chatId]: state } };
}

/** A chat left: only its newest CHAT_FIRST stay, as the welcome brought them. One whose newest end was let go is read again instead. */
export function trimmed(messages: readonly Message[], pages: Pages, chatId: string): { messages: Message[]; pages: Pages } {
  const page = pages[chatId];
  if (!page) return { messages: [...messages], pages };
  let count = 0;
  for (const m of messages) if (m.chatId === chatId) count++;
  if (count <= CHAT_FIRST) return { messages: [...messages], pages };
  let drop = count - CHAT_FIRST;
  const kept = messages.filter((m) => m.chatId !== chatId || drop-- <= 0);
  return { messages: kept, pages: { ...pages, [chatId]: { older: true, newer: page.newer } } };
}

/** One more unread message, counted no further than the server counts. */
export const plusOne = (n: number | undefined) => Math.min(MAX_UNREAD_COUNTED, (n ?? 0) + 1);
