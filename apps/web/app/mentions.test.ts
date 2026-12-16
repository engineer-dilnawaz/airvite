import { describe, expect, it } from "vitest";
import { findMentions, mentionLabel, mentionTyped, mentionsMe } from "@landrop/protocol/mentions";

/**
 * A mention travels as plain "@Name" in the words, so recognising it is all a device has: the wrong person tapped, or
 * an email address read as a mention, would send someone to the wrong chat. The same cases as the Android app's.
 */
describe("mentions", () => {
  const sam = { id: "a", name: "Sam" };
  const samLee = { id: "b", name: "Sam Lee" };

  it("lets the longest known name win, so @Sam Lee is not read as @Sam", () => {
    const found = findMentions("hi @Sam Lee and @sam", [sam, samLee], "Me");
    expect(found.map((f) => f.who?.id)).toEqual(["b", "a"]);
    expect([found[0].start, found[0].end]).toEqual([3, 11]);
  });

  it("doesn't take an @ inside a word (an email) or before an unknown name as a mention", () => {
    expect(findMentions("mail sam@Sam.com or @Samuel", [sam], "Me")).toEqual([]);
  });

  it("marks a mention of your own name as you", () => {
    expect(mentionsMe("ping @Brave Panda!", "Brave Panda")).toBe(true);
    expect(mentionsMe("Brave Panda without the at", "Brave Panda")).toBe(false);
    expect(findMentions("@brave panda", [sam], "Brave Panda")).toEqual([{ start: 0, end: 12, self: true }]);
  });

  it("tells two people with the same name apart by the start of their id, so a tap opens the right one", () => {
    const first = { id: "3f2a-01", name: "Sam" };
    const second = { id: "9c1d-02", name: "sam" };
    const people = [first, second, samLee];
    // Only a clash is labelled; anyone else is mentioned by name alone.
    expect(mentionLabel(first, people)).toBe("Sam (3f2a)");
    expect(mentionLabel(second, people)).toBe("sam (9c1d)");
    expect(mentionLabel(samLee, people)).toBe("Sam Lee");
    const found = findMentions("@Sam (9c1d) and @sam (3f2a)!", people, "Me");
    expect(found.map((f) => f.who?.id)).toEqual(["9c1d-02", "3f2a-01"]);
    expect([found[0].start, found[0].end]).toEqual([0, 11]);
    // You, by your labelled name, are still you.
    expect(findMentions("hi @Sam (77ab)", people, "Sam", "77ab-me")).toEqual([{ start: 3, end: 14, self: true }]);
  });

  it("suggests from what's typed after the @ up to the cursor", () => {
    expect(mentionTyped("hello @Sa", 9)).toBe("Sa");
    expect(mentionTyped("@", 1)).toBe("");
    expect(mentionTyped("mail sam@x", 10)).toBeUndefined();
    expect(mentionTyped("@sam\nmore", 9)).toBeUndefined();
    // The cursor back inside the name: only what's before it.
    expect(mentionTyped("hi @Samuel", 6)).toBe("Sa");
  });
});
