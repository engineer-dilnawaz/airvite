import { describe, expect, it } from "vitest";
import { SEARCH_CAP, type Message } from "@landrop/protocol";
import { matchLabel, searchAcross, searchLoaded, totalOf, type ChatSearcher, type Found } from "./chat-search";

/**
 * A person with two devices is one chat in the window but two on the host: stepping through a search must meet every
 * match of both once, in the order the chat shows them, also when both have one in the same millisecond. A host here
 * answers each chat as the server does: by (time, row), older or newer than where it's asked from.
 */
type Row = { id: string; at: number; row: number };
function host(chats: Record<string, Row[]>, dense: string[] = []) {
  return searchAcross(Object.keys(chats), {
    count: async (chatId) => Math.min(SEARCH_CAP, chats[chatId]!.length),
    async step(chatId, _q, from, older, isDense) {
      if (isDense) dense.push(chatId);
      const before = (r: Row) => !from || r.at < from.at || (r.at === from.at && r.row < from.row);
      const after = (r: Row) => !from || r.at > from.at || (r.at === from.at && r.row > from.row);
      const rows = chats[chatId]!.filter(older ? before : after).sort((a, b) => a.at - b.at || a.row - b.row);
      return (older ? rows.at(-1) : rows[0]) ?? null;
    },
  });
}

async function walk(s: ChatSearcher, older = true, from?: Found, q = "q"): Promise<string[]> {
  const counts = await s.count(q);
  const got: string[] = [];
  for (let hit = await s.step(q, counts, from, older); hit; hit = await s.step(q, counts, hit, older)) got.push(hit.id);
  return got;
}

describe("search across a chat's chats on the host", () => {
  it("meets every match of each once, newest first, ties by chat then row, and back again", async () => {
    const s = host({
      a: [
        { id: "a1", at: 10, row: 1 },
        { id: "a2", at: 20, row: 5 },
        { id: "a3", at: 30, row: 9 },
      ],
      b: [
        { id: "b1", at: 15, row: 1 },
        { id: "b2", at: 20, row: 2 },
        { id: "b3", at: 20, row: 3 },
      ],
    });
    const older = await walk(s);
    expect(older).toEqual(["a3", "b3", "b2", "a2", "b1", "a1"]);
    const counts = await s.count("q");
    let oldest = await s.step("q", counts, undefined, true);
    while (oldest) {
      const next = await s.step("q", counts, oldest, true);
      if (!next) break;
      oldest = next;
    }
    expect(await walk(s, false, oldest)).toEqual(["b1", "a2", "b2", "b3", "a3"]);
  });

  it("counts no more than the cap together, and reads a chat with that many by stepping", async () => {
    const many = Array.from({ length: SEARCH_CAP }, (_, i) => ({ id: `x${i}`, at: i, row: i + 1 }));
    const dense: string[] = [];
    const s = host({ a: many, b: [{ id: "y", at: 5000, row: 1 }] }, dense);
    expect(totalOf(await s.count("q"))).toBe(SEARCH_CAP);
    expect((await walk(s)).length).toBe(SEARCH_CAP + 1);
    expect(new Set(dense)).toEqual(new Set(["a"]));
  });

  it("says the count as the phones do, 999+ past the cap", () => {
    expect(matchLabel(0, 12)).toBe("1 of 12");
    expect(matchLabel(4, SEARCH_CAP)).toBe("5 of 999+");
  });
});

describe("search in what's loaded", () => {
  const m = (id: string, text?: string, name?: string): Message => ({
    id,
    chatId: "c",
    senderId: "s",
    senderName: "s",
    createdAt: 0,
    ...(text && { text }),
    ...(name && { attachment: { name, size: 1, mimeType: "application/pdf", status: "ready" as const } }),
  });
  // Search finds what people wrote, as on the phone: a file whose name matches isn't a match.
  it("finds words inside, never a file's name, newest first, and steps both ways", async () => {
    const s = searchLoaded([m("1", "Report due"), m("2", "nothing"), m("3", undefined, "report.pdf"), m("4", "the REPORT")]);
    expect(await s.count("report")).toEqual([2]);
    expect(await walk(s, true, undefined, "report")).toEqual(["4", "1"]);
    expect(await walk(s, false, { id: "1", at: 0, row: 0, chat: 0 }, "report")).toEqual(["4"]);
  });
});
