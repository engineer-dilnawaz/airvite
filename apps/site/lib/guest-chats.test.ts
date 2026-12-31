import { createECDH } from "node:crypto";
import { describe, expect, it } from "vitest";
import { chatOf, hashOf, MAX_CHATS, parseChats, removeChat, saveChat, type SavedChat } from "./guest-chats";

const key = () => {
  const e = createECDH("prime256v1");
  e.generateKeys();
  return e.getPublicKey().toString("base64url");
};
const G = key();
const I = "A".repeat(22);
const K = "B".repeat(43);
const link = (h = "192.168.1.5:4545", g = G, i = I, extra = "") => `#h=${h}&i=${i}&k=${K}&g=${g}${extra}`;

describe("saved guest chats", () => {
  // A guest who comes back from the Home Screen must land in the same chat the QR opened, so the saved link must hop
  // exactly as the QR did.
  it("keeps the whole link, so it hops again as the QR did", () => {
    const chat = chatOf(link(), 1)!;
    expect(chatOf(hashOf(chat), 1)).toEqual(chat);
    expect(chat.name).toBe("Chat on 192.168.1.5:4545");
    expect(chatOf(link(undefined, undefined, undefined, `&n=${encodeURIComponent("Dil's Mac")}`), 1)!.name).toBe("Dil's Mac");
  });

  it("never saves a link that isn't a valid invite", () => {
    expect(chatOf("", 1)).toBeNull();
    expect(chatOf(link("8.8.8.8:80"), 1)).toBeNull();
  });

  // One host is one chat: a new QR from the same host replaces the old invite instead of listing the host twice.
  it("replaces the same host with its newest invite, newest first", () => {
    const other = chatOf(link("10.0.0.2:4545", key()), 1)!;
    const old = chatOf(link(), 2)!;
    const fresh = chatOf(link("192.168.1.9:4545", G, "Z".repeat(22)), 3)!;
    const list = saveChat(saveChat(saveChat([], other), old), fresh);
    expect(list.map((c) => c.h)).toEqual(["192.168.1.9:4545", "10.0.0.2:4545"]);
    expect(list[0].i).toBe("Z".repeat(22));
  });

  it("keeps at most MAX_CHATS, dropping the least recently opened", () => {
    let list: SavedChat[] = [];
    for (let n = 0; n < MAX_CHATS + 5; n++) list = saveChat(list, chatOf(link(`10.0.0.${n + 1}:4545`, key()), n)!);
    expect(list).toHaveLength(MAX_CHATS);
    expect(list[0].lastOpened).toBe(MAX_CHATS + 4);
    expect(list.at(-1)!.lastOpened).toBe(5);
  });

  it("removes one host and leaves the rest", () => {
    const a = chatOf(link(), 1)!;
    const b = chatOf(link("10.0.0.2:4545", key()), 2)!;
    expect(removeChat([b, a], G)).toEqual([b]);
  });

  // Storage can hold anything (an older format, a hand edit): bad entries are dropped instead of breaking the page.
  it("reads back only well-formed, valid entries", () => {
    const good = chatOf(link(), 1)!;
    expect(parseChats(JSON.stringify([good, { ...good, g: "nope" }, null, 5, { ...good, h: "evil.com:80" }]))).toEqual([good]);
    expect(parseChats("{not json")).toEqual([]);
    expect(parseChats(null)).toEqual([]);
  });
});
