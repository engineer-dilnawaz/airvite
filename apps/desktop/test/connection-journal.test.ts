import { describe, expect, it } from "vitest";
import { Journal, type JournalEntry } from "@landrop/lan-server/journal";
import { journalUploader, MAX_UPLOAD_BYTES, MAX_UPLOAD_LINES, MAX_UPLOADS_PER_HOUR, nextBatch, outcomeOf } from "../src/connection-journal";

const device = () => ({ id: "0123456789abcdef0123456789abcdef", name: "Studio Mac", platform: "mac" as const });
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

/** A journal in memory, with every upload the website was sent. */
function setup(answer: (n: number) => number | undefined, maxBytesPerDay?: number) {
  let clock = at(2026, 12, 30);
  const journal = new Journal(() => clock);
  const posts: { day: string; lines: string[] }[] = [];
  const uploader = journalUploader({
    url: "https://example.test/api/devconnections",
    journal,
    device,
    now: () => clock,
    maxBytesPerDay,
    post: async (_url, body) => {
      const b = body as { day: string; lines: string[] };
      posts.push(b);
      return answer(posts.length);
    },
  });
  return { journal, posts, uploader, tick: (ms: number) => (clock += ms), set: (t: number) => (clock = t) };
}

describe("connection journal uploads", () => {
  // The website appends one day's file per upload: lines from two days in one upload would land in the wrong file.
  it("sends the oldest day first, each day apart, at most 2000 lines an upload", () => {
    const pending: JournalEntry[] = [
      ...Array.from({ length: MAX_UPLOAD_LINES + 5 }, (_, i) => ({ seq: i + 1, at: at(2026, 12, 29, 23), text: `line ${i}` })),
      { seq: 9999, at: at(2026, 12, 30, 1), text: "next day" },
    ];
    const batch = nextBatch(pending)!;
    expect(batch.day).toBe("2026-12-29");
    expect(batch.lines).toHaveLength(MAX_UPLOAD_LINES);
    expect(batch.lines[0]).toMatch(/^23:00:00\.000 · line 0$/);
    expect(batch.lastSeq).toBe(MAX_UPLOAD_LINES);
    expect(nextBatch(pending.slice(MAX_UPLOAD_LINES))!.lines).toHaveLength(5);
  });

  // 429 (too many this hour) and 503 (not set up yet) are "not now": dropping the lines would lose the very drop
  // the journal exists to explain. 400 is "never": kept, it would be refused at every try forever.
  it("keeps lines on 429, 503 and no internet, and drops only what the website refuses as wrong", () => {
    expect(outcomeOf(200)).toBe("sent");
    expect(outcomeOf(429)).toBe("later");
    expect(outcomeOf(503)).toBe("later");
    expect(outcomeOf(undefined)).toBe("later");
    expect(outcomeOf(400)).toBe("drop");
  });

  it("backs off on 429: nothing is lost, and it all goes at the next try", async () => {
    let busy = true;
    const { journal, posts, uploader } = setup(() => (busy ? 429 : 200));
    journal.note("Infinix (ab12cd) away: no answer");
    journal.note("couldn't deliver to Infinix (ab12cd) at http://192.168.1.9:4545: no answer");
    await uploader.run();
    expect(posts).toHaveLength(1);
    expect(journal.pending()).toHaveLength(2);
    busy = false;
    await uploader.run();
    expect(posts).toHaveLength(2);
    expect(posts[1]!.lines).toHaveLength(2);
    expect(journal.pending()).toHaveLength(0);
    uploader.stop();
  });

  // A bad hour of failed uploads must not use up the day's allowance, or a bad day's lines would wait a whole day.
  it("counts only uploads that landed toward the day", async () => {
    let down = true;
    const { journal, posts, uploader, tick } = setup(() => (down ? undefined : 200), 600);
    journal.note("x".repeat(300));
    await uploader.run();
    tick(60_000);
    await uploader.run();
    expect(posts).toHaveLength(2);
    down = false;
    tick(60_000);
    await uploader.run();
    expect(posts).toHaveLength(3);
    expect(journal.pending()).toHaveLength(0);
    uploader.stop();
  });

  // Far under what the website and GitHub take in one go, so an upload is never refused for its size and stuck forever.
  it("keeps each upload under MAX_UPLOAD_BYTES", () => {
    const pending: JournalEntry[] = Array.from({ length: 1_000 }, (_, i) => ({ seq: i + 1, at: at(2026, 12, 30), text: "z".repeat(1_900) }));
    const batch = nextBatch(pending)!;
    expect(batch.lines.join("").length).toBeLessThanOrEqual(MAX_UPLOAD_BYTES);
    expect(batch.lines.length).toBeGreaterThan(100);
    expect(nextBatch(pending.slice(batch.lines.length))!.lines[0]).toBeDefined();
  });

  // The website refuses past 30 an hour from one device; a burst of drops must not spend the hour in a minute.
  it("never sends more than 30 uploads an hour", async () => {
    const { journal, posts, uploader, tick } = setup(() => 200);
    for (let i = 0; i < 40; i++) {
      journal.note(`drop ${i}`);
      await uploader.run();
      tick(10_000);
    }
    expect(posts).toHaveLength(MAX_UPLOADS_PER_HOUR);
    tick(3_600_000);
    await uploader.run();
    expect(posts).toHaveLength(MAX_UPLOADS_PER_HOUR + 1);
    uploader.stop();
  });

  // A runaway day (a crash loop logging) still stops at the day's cap; the rest waits, kept, for the next day.
  it("stops at the day's cap, and keeps the rest for tomorrow", async () => {
    const cap = 1_000_000;
    const { journal, posts, uploader, tick, set } = setup(() => 200, cap);
    const long = "x".repeat(400);
    let sent = 0;
    for (let i = 0; i < 60; i++) {
      for (let j = 0; j < 100; j++) journal.note(`${long} ${i}.${j}`);
      await uploader.run();
      tick(130_000);
    }
    for (const p of posts) sent += JSON.stringify({ device: device(), ...p }).length;
    expect(sent).toBeLessThanOrEqual(cap);
    expect(journal.pending().length).toBeGreaterThan(0);
    const before = posts.length;
    set(at(2026, 12, 31, 9));
    await uploader.run();
    expect(posts.length).toBeGreaterThan(before);
    uploader.stop();
  });

  // Screens and Developer mode's notes stay on this computer: only connection lines ever leave it.
  it("never uploads local-only lines", async () => {
    const { journal, posts, uploader } = setup(() => 200);
    journal.note("screen chats", { local: true });
    journal.note("server on port 4545");
    await uploader.run();
    expect(posts[0]!.lines.map((l) => l.split(" · ")[1])).toEqual(["server on port 4545"]);
    uploader.stop();
  });
});
