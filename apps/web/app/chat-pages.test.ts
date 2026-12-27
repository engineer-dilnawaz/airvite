import { CHAT_FIRST, CHAT_HELD, type Message } from "@landrop/protocol";
import { describe, expect, it } from "vitest";
import { inWindow, pagesOf, trimmed, withPage } from "./chat-pages";

const msg = (chatId: string, at: number): Message => ({ id: `${chatId}-${at}`, chatId, senderId: "x", senderName: "x", createdAt: at, text: String(at) });
const run = (chatId: string, from: number, n: number) => Array.from({ length: n }, (_, i) => msg(chatId, from + i));
const idsOf = (ms: readonly Message[], chatId: string) => ms.filter((m) => m.chatId === chatId).map((m) => m.createdAt);

/**
 * The laptop holds a window of each chat, as Android's pager does. A page put in the wrong place, a window that grows
 * past CHAT_HELD, or a live message dropped into a gap would show a chat out of order or missing messages.
 */
describe("a chat's loaded pages", () => {
  it("knows a chat that came full may have more before it", () => {
    const pages = pagesOf([...run("a", 1000, CHAT_FIRST), ...run("b", 1, 3)]);
    expect(pages).toEqual({ a: { older: true, newer: false }, b: { older: false, newer: false } });
  });

  it("adds older pages before, keeps other chats in time order, and lets the newest end go past the limit", () => {
    let messages = [...run("a", 1000, CHAT_FIRST), ...run("b", 1050, 2)].sort((x, y) => x.createdAt - y.createdAt);
    let pages = pagesOf(messages);
    for (let from = 1000 - 50; idsOf(messages, "a").length < CHAT_HELD; from -= 50) {
      ({ messages, pages } = withPage(messages, pages, "a", { messages: run("a", from, 50), older: true, newer: false }, "older"));
    }
    expect(pages.a).toEqual({ older: true, newer: false });
    ({ messages, pages } = withPage(messages, pages, "a", { messages: run("a", 800, 50), older: true, newer: true }, "older"));
    const a = idsOf(messages, "a");
    expect(a).toHaveLength(CHAT_HELD);
    expect(a[0]).toBe(800);
    expect(a).toEqual([...a].sort((x, y) => x - y));
    expect(pages.a!.newer).toBe(true);
    expect(idsOf(messages, "b")).toEqual([1050, 1051]);
    expect(messages.map((m) => m.createdAt)).toEqual(messages.map((m) => m.createdAt).sort((x, y) => x - y));
  });

  it("keeps out a live message that would land in a gap, and lets one in where it belongs", () => {
    const messages = run("a", 100, 10);
    const far = { a: { older: true, newer: true } };
    expect(inWindow(messages, far, msg("a", 500))).toBe(false);
    expect(inWindow(messages, far, msg("a", 50))).toBe(false);
    expect(inWindow(messages, far, msg("a", 105))).toBe(true);
    expect(inWindow(messages, { a: { older: true, newer: false } }, msg("a", 500))).toBe(true);
    expect(inWindow(messages, {}, msg("c", 1))).toBe(true);
  });

  it("goes back to the newest page when the chat is left", () => {
    const messages = [...run("a", 1, CHAT_HELD), msg("b", 5)].sort((x, y) => x.createdAt - y.createdAt);
    const left = trimmed(messages, { a: { older: true, newer: false } }, "a");
    expect(idsOf(left.messages, "a")).toEqual(run("a", 1 + CHAT_HELD - CHAT_FIRST, CHAT_FIRST).map((m) => m.createdAt));
    expect(idsOf(left.messages, "b")).toEqual([5]);
    expect(left.pages.a!.older).toBe(true);
  });

  it("replaces the whole chat with a page read around a message", () => {
    const { messages, pages } = withPage(run("a", 1, 20), { a: { older: true, newer: false } }, "a", { messages: run("a", 500, 5), older: true, newer: true }, "replace");
    expect(idsOf(messages, "a")).toEqual([500, 501, 502, 503, 504]);
    expect(pages.a).toEqual({ older: true, newer: true });
  });
});
